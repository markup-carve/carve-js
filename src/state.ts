// The state of one block pass. Its arrays are kept across parses (the phase 0 spike measured
// that a fresh event array per parse more than doubles the time on small documents),
// so a parse takes its state from a pool and a parse started inside another one gets its own.
import { EVENT_WIDTH } from './events.ts'

/** C2-B-190: the deepest container stack. The document at index 0 is not counted. */
export const MAX_DEPTH = 200
export const NO_LEAF = -1
export const NO_LINE = -1
export const NO_DEPTH = -1

const INITIAL_EVENTS = 1024 * EVENT_WIDTH
const INITIAL_LINES = 256
const POOL_SIZE = 4

/** C2-B-001: the open containers of the stack of open blocks, outermost first, with the document at index 0. */
export interface Containers {
  // `column` is the marker column of an item, a description or a footnote body, the column of a
  // description list and the run length of a div. `style` holds the enter flags that are the kind of a list or of a div.
  kind: Uint8Array
  column: Int32Array
  // The content column of an item, a description or a footnote body, or -1 until a block opens in it (C2-B-027).
  content: Int32Array
  style: Uint8Array
  loose: Uint8Array
  depth: number
}

/**
 * C2-B-001: the innermost entry of the stack of open blocks, the open leaf with what its opener set:
 * NO_LEAF, a text leaf, an opaque leaf or TABLE, whose rows are read like a leaf's lines.
 */
export interface OpenLeaf {
  kind: number
  // The first line of the open text leaf and the number of its lines (C2-B-017, C2-B-157).
  start: number
  end: number
  lines: number
  /** Column of the marker of the open label (C2-B-234). */
  column: number
  /** C2-B-083: the parts of its tail the open link definition may still take. */
  definitionTail: number
  // Closer character, opener run length and opener column of the open opaque leaf.
  fenceChar: number
  fenceLength: number
  fenceColumn: number
  /** C2-B-116, C2-B-147: the open code fence is a raw block, which takes no caption. */
  raw: boolean
  // The open line block: whether a stanza is open, and the run length and opener indent of the comment block open in
  // its body (C2-B-123, C2-B-029).
  stanzaOpen: boolean
  commentRun: number
  commentColumn: number
  // The open table: its head rows, whether the head is still open, and per column the width of the cell
  // that covers it in the row above (C2-B-174).
  tableHeadRows: number
  tableHeadOpen: boolean
  /** C2-B-186: the head rows a valid `header-rows` count sets, or -1 where the header marks make the head. */
  tableHeadLimit: number
  /** C2-B-187: the rows of the open table, its footer count, and whether an empty `body-rows` may end its head. */
  tableRows: number
  tableFooterRows: number
  tableHeadEndsAtFoot: boolean
  tableWidths: number[]
  /** C2-B-176: whether a cell that a continuation row adds to the last head row is a header cell. */
  tableFormedHeader: boolean
}

/**
 * C2-B-001: the five facts kept about the lines directly above, beside the stack of open blocks.
 * Whether the line is line 1 of the document (C2-B-161) is not kept: the loop of the pass knows it.
 */
export interface LinesAbove {
  /** C2-B-052, C2-B-062: blank lines since the last line that was not blank. */
  blankCount: number
  /** C2-B-146: stack depth at which the block that closed directly above takes a caption, or NO_DEPTH. */
  captionDepth: number
  /** C2-B-090, C2-B-092: stack depth at which attribute lines are pending, or NO_DEPTH. */
  attributesDepth: number
  /** Source range of the pending attribute lines and the index of the first one's enter event. */
  attributesStart: number
  attributesEnd: number
  attributesEvent: number
  /** C2-B-137: a comment stands in the range, whose braces are no attributes. */
  attributesSplit: boolean
  /** C2-B-091: the next enter event of the line takes the pending attribute lines. */
  takeAttributes: boolean
  /** C2-B-113: first of the blank lines at the end of an open opaque body that no later line has claimed yet. */
  heldBlankLine: number
}

/**
 * The cursor in the current line. `column` counts from the start of the line (C2-B-005);
 * `origin` is the column after the innermost matched quote mark and `prefixEnd` its offset (C2-B-003).
 */
export interface LineCursor {
  pos: number
  column: number
  origin: number
  prefixEnd: number
  /** The column at `prefixEnd`: `origin`, or the width of a virtual prefix (C2-B-251). */
  prefixColumn: number
}

/** A plus form found by the block pass (C2-B-240, C2-B-241): where its `+` stands and what became of it. */
export interface PlusRecord {
  marker: boolean
  /** Offset of the `+`. */
  plus: number
  /** Effective: the offset after the last region line. Refused: -1. */
  regionEnd: number
  /** Refused: the reason (`PLUS_REFUSED_*`). Effective: the host prefix of C2-B-251. */
  reason: number
  prefix: string
  /** The closer of the open body the plus ends (C2-B-256), or ''. */
  closer: string
}

/** The line reads of the block pass that the plus rules need; the block pass hands them over, so neither module imports the other. */
export interface BlockReads {
  matchContainers: (state: BlockState, lineStart: number, end: number) => number
  matchBehindPrefix: (state: BlockState, lineStart: number, end: number) => number
  interruptsLeaf: (state: BlockState, matched: number, lineStart: number, end: number) => boolean
  captionsAfterParagraph: (state: BlockState, matched: number, end: number) => boolean
  captionsAfterBlock: (state: BlockState, matched: number, end: number) => boolean
  isCommentCloserLine: (state: BlockState, lineStart: number, end: number) => boolean
  continuesStanza: (state: BlockState, matched: number, lineStart: number, end: number) => boolean
}

/** C2-B-243 to C2-B-252: the open attachment region and a marker line still waiting for its target line. */
export interface PlusState {
  /** Stack index of the region's host, or NO_DEPTH. */
  host: number
  /** Whether the region's target has opened (C2-B-246). */
  opened: boolean
  /** The next physical line continues the marker line of a marker-line plus (C2-B-252). */
  merge: boolean
  /** The current line is read behind the host prefix. */
  virtual: boolean
  /** Width of the host prefix, or of the merged marker line, and the column behind its last quote mark. */
  column: number
  origin: number
  /** Physical lines of consumed standalone plus lines, which read as blank (C2-B-245). */
  blankLines: number[]
  records: PlusRecord[]
  reads: BlockReads
}

export interface BlockState {
  src: string
  /** Whether the source starts a file, so its line 1 may hold a byte-order mark and open frontmatter. */
  frontmatterOpens: boolean
  /** The colon run most recently probed on this line. */
  divRunPos: number
  divRunEnd: number
  divRunLength: number

  // The output: events and the line-start table, which the tree builder reads.
  events: Int32Array
  eventLength: number
  lineStarts: Int32Array
  lineCount: number
  // End of the last line that belongs to a block. Closing blocks end here.
  contentEnd: number
  /** C2-B-234: offsets of the comments of comment-only lines that would, as text, end the open label. */
  labelEnds: number[]

  containers: Containers
  leaf: OpenLeaf
  above: LinesAbove
  cursor: LineCursor
  plus: PlusState
}

const refuse = (): never => {
  throw new Error('the block pass sets the line reads before it reads a line')
}
const NO_READS: BlockReads = {
  matchContainers: refuse, matchBehindPrefix: refuse, interruptsLeaf: refuse,
  captionsAfterParagraph: refuse, captionsAfterBlock: refuse, isCommentCloserLine: refuse, continuesStanza: refuse,
}

function createState(): BlockState {
  return {
    src: '',
    frontmatterOpens: true,
    divRunPos: -1,
    divRunEnd: -1,
    divRunLength: 0,
    events: new Int32Array(INITIAL_EVENTS),
    eventLength: 0,
    lineStarts: new Int32Array(INITIAL_LINES),
    lineCount: 0,
    contentEnd: 0,
    labelEnds: [],
    containers: {
      kind: new Uint8Array(MAX_DEPTH + 1),
      column: new Int32Array(MAX_DEPTH + 1),
      content: new Int32Array(MAX_DEPTH + 1),
      style: new Uint8Array(MAX_DEPTH + 1),
      loose: new Uint8Array(MAX_DEPTH + 1),
      depth: 0,
    },
    leaf: {
      kind: NO_LEAF, start: 0, end: 0, lines: 0, column: 0, definitionTail: 0, fenceChar: 0, fenceLength: 0, fenceColumn: 0, raw: false,
      stanzaOpen: false, commentRun: 0, commentColumn: 0,
      tableHeadRows: 0, tableHeadOpen: false, tableHeadLimit: -1, tableRows: 0, tableFooterRows: 0, tableHeadEndsAtFoot: false,
      tableWidths: [], tableFormedHeader: false,
    },
    above: {
      blankCount: 0, captionDepth: NO_DEPTH, attributesDepth: NO_DEPTH, attributesStart: 0, attributesEnd: 0, attributesEvent: 0,
      attributesSplit: false, takeAttributes: false, heldBlankLine: NO_LINE,
    },
    cursor: { pos: 0, column: 0, origin: 0, prefixEnd: 0, prefixColumn: 0 },
    plus: {
      host: NO_DEPTH, opened: false, merge: false, virtual: false, column: 0, origin: 0,
      blankLines: [], records: [], reads: NO_READS,
    },
  }
}

const pool: BlockState[] = []

export function acquireState(): BlockState {
  return pool.pop() ?? createState()
}

/** Gives a state back. Its events and line table must not be read after this. */
export function releaseState(state: BlockState): void {
  state.src = ''
  state.frontmatterOpens = true
  if (state.labelEnds.length > 0) state.labelEnds = []
  if (state.leaf.tableWidths.length > 0) state.leaf.tableWidths = []
  if (state.plus.records.length > 0) state.plus.records = []
  if (state.plus.blankLines.length > 0) state.plus.blankLines = []
  if (pool.length < POOL_SIZE) pool.push(state)
}

export function writeEvent(state: BlockState, tag: number, a: number, b: number): void {
  const at = state.eventLength
  if (at === state.events.length) {
    const grown = new Int32Array(at * 2)
    grown.set(state.events)
    state.events = grown
  }
  const events = state.events
  events[at] = tag
  events[at + 1] = a
  events[at + 2] = b
  state.eventLength = at + EVENT_WIDTH
}

/** C2-B-052: the blank lines directly above the current line, those an open opaque body holds back (C2-B-113) included. */
export function blanksAbove(state: BlockState): number {
  const { blankCount, heldBlankLine } = state.above
  return heldBlankLine === NO_LINE ? blankCount : state.lineCount - 1 - heldBlankLine
}

export function addLine(state: BlockState, start: number): void {
  const at = state.lineCount
  if (at === state.lineStarts.length) {
    const grown = new Int32Array(at * 2)
    grown.set(state.lineStarts)
    state.lineStarts = grown
  }
  state.lineStarts[at] = start
  state.lineCount = at + 1
}
