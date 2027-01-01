// The state of one inline pass over one content. Like the block state it is reused: its arrays
// are kept across contents, and a pass started inside another one takes its own state from the pool.
import { AltImages } from './alt-images.ts'
import type { AttributeMemo } from './attributes.ts'
import { EVENT_WIDTH } from './events.ts'
import type { TextNotes } from './text-notes.ts'
import { NoteRecord } from './note-record.ts'
import type { FirstMark } from './first-mark.ts'
import type { NoteAside } from './note-aside.ts'
import type { EntryList } from './open-entries.ts'
import type { ScanMark } from './scan-mark.ts'
import { NO_CHARACTER } from './unicode.ts'

// A token is seven ints: kind, start, end and four fields whose meaning depends on the kind.
// Offsets count in the content. The text between two tokens is plain text.
export const TOKEN_WIDTH = 7
export const TOKEN_START = 1
export const TOKEN_END = 2
export const TOKEN_A = 3
export const TOKEN_B = 4
export const TOKEN_C = 5
export const TOKEN_D = 6

// Token kinds below the inline kinds. An atom has the kind of its node, its payload in A and B,
// its enter flags in C and its aux in D.
/** A token that turned out to be text: a failed opener, a closer with no partner. */
export const TOKEN_TEXT = 0
/** A bracket opener. A: its form. B: the token of its closer, or NONE. C: the kind of its node, or 0. */
export const TOKEN_OPEN = 1
/** A closing bracket. A: the token of its opener. */
export const TOKEN_CLOSE = 2
/** A link tail. A, B: the destination. C: the start of the quoted title, or NONE. */
export const TOKEN_TAIL = 3
/** A bare delimiter. A: its mark. B: the token of its partner, or NONE. C: what it can do. */
export const TOKEN_DELIMITER = 4
export const TOKEN_BRACED_OPEN = 5
/** A mark before a closing brace. C: what the mark can do as a bare delimiter (C2-I-057). */
export const TOKEN_BRACED_CLOSE = 6
/** Text that is printed as written (C2-I-035). */
export const TOKEN_LITERAL = 7

export const NONE = -1

// Forms of a bracket opener.
export const OPEN_PLAIN = 0
export const OPEN_IMAGE = 1
export const OPEN_FOOTNOTE = 2
export const OPEN_EXTENSION = 3

// What a bare delimiter can do (C2-I-047, C2-I-048), and whether it stands between two word characters (C2-I-053).
export const CAN_OPEN = 1
export const CAN_CLOSE = 2
export const BETWEEN_WORDS = 4

const INITIAL_TOKENS = 256 * TOKEN_WIDTH
const INITIAL_EVENTS = 512 * EVENT_WIDTH
const INITIAL_STACK = 256
const INITIAL_LINES = 16
const INITIAL_TEXT = 1024
const POOL_SIZE = 4

export interface InlineState extends AttributeMemo {
  src: string
  /** The content: its lines joined by one line feed (C2-I-003), without trailing spaces and tabs. */
  text: string
  end: number
  // Per line of the content: its offset in the content and in the source.
  lineText: Int32Array
  lineSource: Int32Array
  lineCount: number
  /** C2-B-135: a line block reads `%%` as text. */
  lineComments: boolean
  cell: boolean
  /** C2-I-015: backtick runs indexed by length, once a run found no closer. */
  codeRuns: Map<number, number[]> | null
  /** Where the runs of `codeRuns` start. */
  codeRunsFrom: number
  /** End of the last backtick run tried inside a cell (C2-I-015). */
  codeRunEnd: number
  /** C2-H-172: whether the text the scan has read so far holds a bidirectional control. */
  bidi: boolean
  /** Definition keys from the completed block pass, including definitions after this content. */
  definitions: ReadonlySet<string> | null
  /** The characters all passes over the contents read so far. */
  charactersRead: number

  tokens: Int32Array
  tokenLength: number
  /** End of the last token, so that a break or a comment takes only spaces that are still text. */
  tokenEnd: number
  events: Int32Array
  eventLength: number

  // Open bracket openers, as token offsets.
  brackets: Int32Array
  bracketDepth: number
  /**
   * C2-I-089: the starts of the inline footnotes that closed in the first pass and in each pass since, with the offset
   * of their `]` (NONE for one the first pass left open, tried next with its caret pairs as brackets), inside which a
   * caret pair opens nothing; null in the first pass, which reads every caret pair and only notes whether one stood
   * inside a note.
   */
  closedNotes: Map<number, number> | null
  /** C2-I-089: the notes that closed only while a caret pair in them opened, which are text. */
  textNotes: TextNotes | null
  /** Whether the first pass read a caret pair inside an open note. */
  caretInNote: boolean
  /** How far a note reaches that closes only as the passes read ahead: what is settled up to there may open it again. */
  hiddenTo: number
  /** Whether the pass read a note as text that a `%%` behind it may still close. */
  noteMayClose: boolean
  /** How the first pass stands behind what it read of the part, and whether later ones followed it. */
  firstPass: FirstMark | null
  /** What is known of the open entries at the last line start, once the content is read in parts. */
  openEntries: EntryList | null
  /** Where the tokens of a first pass that went on start, or NONE in another pass. */
  firstBase: number
  wentOn: boolean
  /** What passes on the side write to, once the content needed one. */
  aside: NoteAside | null
  /** The notes that never close and that parts of the content ended in. */
  endedInNotes: number[]
  /** How many parts may still be tried once more in vain. */
  retriesLeft: number
  /** The characters that walks inside notes read (`NoteWalk`). */
  walked: number
  /** In the last read that came to the end: the start of the last note that is text and closed over some text, or -1. */
  spanTo: number
  /** Whether a walk inside a note reads. */
  walks: boolean
  /** Whether a note formed in the last pass that holds a note. */
  noteInNote: boolean
  /** The brackets behind the note of `closedNotes` that is open at the scan (C2-I-089 with C2-I-118). */
  noteRecord: NoteRecord
  /** The characters that notes may still read on their own. */
  ownReadsLeft: number
  /** The characters that later passes may still read in vain behind a first pass that stopped short. */
  shortReadsLeft: number
  /** C2-I-074: which open images keep a `%%` in their alt as source, and what the last pass read of them. */
  images: AltImages
  /** Where the part that is read starts. */
  mark: ScanMark | null
  /** The inline footnotes open on the bracket stack. */
  notesOpen: number
  /** C2-I-089: the notes this pass opened, with the offset of their `]`, or NONE while open; an image alt drops no entry. */
  passNotes: Map<number, number>
  /** C2-B-138: the content offsets of the comment-only lines, which no atom spans, once an atom asked. */
  commentLines: number[] | null

  // Memos that let an opener fail in bounded work. Each holds the offset up to which a search
  // has already found nothing, or NONE. The three closer memos hold the offset from which on no
  // closer follows, or NONE: an opener before it has not failed (C2-I-025, C2-I-060, C2-I-076).
  commentCloserMissingFrom: number
  editorialCloserMissingFrom: number
  labelCloserMissingFrom: number
  /** C2-I-077: the range from a failed label's start to the line comment that failed it; no label in it closes. */
  labelCommentFrom: number
  labelCommentAt: number
  /** The last `]` that was looked for behind such a comment, and from where on it is the next one. */
  labelCloserFrom: number
  labelCloserAt: number
  /** C2-I-077: the line comments that failed a label in the last pass, which lint reports. */
  labelComments: number[]
  xrefFailEnd: number
  // The destination run that was scanned last: its range, the parenthesis depth before each of
  // its characters and the lowest depth from each character on.
  tailStart: number
  tailEnd: number
  tailTitleFailed: boolean
  tailDepth: Int32Array
  tailLowest: Int32Array
  // Results of the last link tail and attribute block that were read.
  tailDestinationEnd: number
  tailTitleStart: number

  // The delimiter stack (C2-I-008). An entry is a token, its class, the entry of its class below
  // it, and the offsets of the last slash and star between two word characters when it was pushed.
  stackToken: Int32Array
  stackClass: Int8Array
  stackBelow: Int32Array
  stackSlash: Int32Array
  stackStar: Int32Array
  stackLength: number
  stackLive: number
  classTop: Int32Array
  stackFloor: number
  lastSlash: number
  lastStar: number

  // The shadow of the delimiter stack the scan keeps to count open entries (inline-depth.ts, C2-I-118).
  depthClass: Int8Array
  depthToken: Int32Array
  depthSlash: Int32Array
  depthStar: Int32Array
  depthLength: number
  depthLive: number
  /** The most entries that were open when an opener was read. */
  depthPeak: number
  /** The first bracket that was text for want of room, or Infinity. */
  refusedFrom: number
  /** Unclosed notes that became text still count as pushed openers for later depth decisions (C2-I-118). */
  depthTextNotes: number
  depthFloor: number
  depthLastSlash: number
  depthLastStar: number

  // Emission: the line of the source cursor, the last search for a line break and its answer,
  // and the typography state.
  line: number
  breakFrom: number
  nextBreak: number
  previous: number
  /** The token behind the text stretch being written (C2-I-117). */
  nextToken: number
  /** Start of the text that is not written yet, and the kind of the last smart node. */
  textRun: number
  smartKind: number
}

function createState(): InlineState {
  return {
    src: '',
    text: '',
    end: 0,
    lineText: new Int32Array(INITIAL_LINES),
    lineSource: new Int32Array(INITIAL_LINES),
    lineCount: 0,
    lineComments: true,
    cell: false,
    codeRuns: null,
    codeRunsFrom: 0,
    codeRunEnd: 0,
    bidi: false,
    definitions: null,
    charactersRead: 0,
    closedNotes: null,
    textNotes: null,
    caretInNote: false,
    hiddenTo: 0,
    noteMayClose: false,
    firstPass: null,
    openEntries: null,
    firstBase: NONE,
    wentOn: false,
    aside: null,
    endedInNotes: [],
    retriesLeft: 0,
    walked: 0,
    spanTo: NONE,
    walks: false,
    noteInNote: false,
    noteRecord: new NoteRecord(),
    ownReadsLeft: 0,
    shortReadsLeft: 0,
    images: new AltImages(),
    mark: null,
    notesOpen: 0,
    passNotes: new Map(),
    commentLines: null,
    tokens: new Int32Array(INITIAL_TOKENS),
    tokenLength: 0,
    tokenEnd: 0,
    events: new Int32Array(INITIAL_EVENTS),
    eventLength: 0,
    brackets: new Int32Array(INITIAL_STACK),
    bracketDepth: 0,
    commentCloserMissingFrom: NONE,
    editorialCloserMissingFrom: NONE,
    labelCloserMissingFrom: NONE, labelCommentFrom: NONE, labelCommentAt: NONE, labelCloserFrom: NONE, labelCloserAt: NONE,
    labelComments: [],
    xrefFailEnd: NONE,
    doubleQuoteFailEnd: NONE,
    singleQuoteFailEnd: NONE,
    valueFailEnd: NONE,
    nestedValues: null,
    tailStart: NONE,
    tailEnd: NONE,
    tailTitleFailed: false,
    tailDepth: new Int32Array(INITIAL_TEXT),
    tailLowest: new Int32Array(INITIAL_TEXT),
    tailDestinationEnd: 0,
    tailTitleStart: NONE,
    stackToken: new Int32Array(INITIAL_STACK),
    stackClass: new Int8Array(INITIAL_STACK),
    stackBelow: new Int32Array(INITIAL_STACK),
    stackSlash: new Int32Array(INITIAL_STACK),
    stackStar: new Int32Array(INITIAL_STACK),
    stackLength: 0,
    stackLive: 0,
    classTop: new Int32Array(16),
    stackFloor: NONE,
    lastSlash: NONE,
    lastStar: NONE,
    depthClass: new Int8Array(INITIAL_STACK),
    depthToken: new Int32Array(INITIAL_STACK),
    depthSlash: new Int32Array(INITIAL_STACK),
    depthStar: new Int32Array(INITIAL_STACK),
    depthLength: 0,
    depthLive: 0,
    depthPeak: 0,
    refusedFrom: Infinity,
    depthTextNotes: 0,
    depthFloor: NONE,
    depthLastSlash: NONE,
    depthLastStar: NONE,
    line: 0,
    breakFrom: 0,
    nextBreak: NONE,
    previous: NO_CHARACTER,
    nextToken: 0,
    textRun: 0,
    smartKind: 0,
  }
}

const pool: InlineState[] = []

export function acquireInlineState(): InlineState {
  return pool.pop() ?? createState()
}

/** Gives a state back. Its events must not be read after this. */
export function releaseInlineState(state: InlineState): void {
  state.src = ''
  state.mark = null
  state.aside = null
  state.noteRecord.release()
  state.nestedValues = null
  state.text = ''
  state.definitions = null
  state.charactersRead = 0
  state.images.cutsLabels = false
  state.images.reset('')
  state.codeRuns = null
  if (pool.length < POOL_SIZE) pool.push(state)
}

function grown(array: Int32Array): Int32Array {
  const larger = new Int32Array(array.length * 2)
  larger.set(array)
  return larger
}

/** Appends a token and returns its offset in the token array. */
export function pushToken(
  state: InlineState, kind: number, start: number, end: number, a: number, b: number, c: number, d: number,
): number {
  const at = state.tokenLength
  if (at + TOKEN_WIDTH > state.tokens.length) state.tokens = grown(state.tokens)
  const tokens = state.tokens
  tokens[at] = kind
  tokens[at + TOKEN_START] = start
  tokens[at + TOKEN_END] = end
  tokens[at + TOKEN_A] = a
  tokens[at + TOKEN_B] = b
  tokens[at + TOKEN_C] = c
  tokens[at + TOKEN_D] = d
  state.tokenLength = at + TOKEN_WIDTH
  state.tokenEnd = end
  return at
}

export function writeInlineEvent(state: InlineState, tag: number, a: number, b: number): void {
  const at = state.eventLength
  if (at + EVENT_WIDTH > state.events.length) state.events = grown(state.events)
  const events = state.events
  events[at] = tag
  events[at + 1] = a
  events[at + 2] = b
  state.eventLength = at + EVENT_WIDTH
}

const LINE_FEED = 10
const SPACE = 32
const TAB = 9
const BACKSLASH = 92

/**
 * C2-I-002: the end of the line `[start, end)` without its spaces and tabs at the end, on every line of
 * the content. A space that a backslash escapes stays (C2-I-011): an odd number of backslashes stands before it.
 */
function lineEnd(src: string, start: number, end: number): number {
  let trimmed = end
  while (trimmed > start && (src.charCodeAt(trimmed - 1) === SPACE || src.charCodeAt(trimmed - 1) === TAB)) trimmed--
  if (trimmed === end || src.charCodeAt(trimmed) !== SPACE) return trimmed
  let first = trimmed
  while (first > start && src.charCodeAt(first - 1) === BACKSLASH) first--
  return (trimmed - first) % 2 === 1 ? trimmed + 1 : trimmed
}

/** The lines `spans[from..to)` of the source, each without its trailing spaces, with one line feed between two. */
function joinLines(src: string, spans: ArrayLike<number>, from: number, to: number): string {
  if (from >= to) return ''
  let text = src.slice(spans[from], lineEnd(src, spans[from]!, spans[from + 1]!))
  for (let at = from + 2; at < to; at += 2) text += `\n${src.slice(spans[at], lineEnd(src, spans[at]!, spans[at + 1]!))}`
  return text
}

/** True when a memo of a missing closer covers an opener whose search starts at `pos`. */
export function closerMissing(from: number, pos: number): boolean {
  return from !== NONE && pos >= from
}

/** Sets the content of a pass: the source spans `spans[from..to)`, as start and end pairs. */
/** C2-B-138: where the content of an atom that opens at `pos` must close: the next comment-only line, or the end. */
export function atomLimit(state: InlineState, pos: number): number {
  if (!state.lineComments) return state.end
  const lines = state.commentLines ??= commentOnlyLines(state)
  let low = 0
  let high = lines.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (lines[middle]! <= pos) low = middle + 1
    else high = middle
  }
  return lines[low] ?? state.end
}

function commentOnlyLines(state: InlineState): number[] {
  const out: number[] = []
  const text = state.text
  for (let line = 1; line < state.lineCount; line++) {
    let at = state.lineText[line]!
    while (text.charCodeAt(at) === 32 || text.charCodeAt(at) === 9) at++
    if (text.charCodeAt(at) === 37 && text.charCodeAt(at + 1) === 37 && text.charCodeAt(at + 2) !== 37) out.push(state.lineText[line]!)
  }
  return out
}

export function setContent(state: InlineState, src: string, spans: ArrayLike<number>, from: number, to: number): void {
  const lines = (to - from) >> 1
  if (lines > state.lineText.length) {
    state.lineText = new Int32Array(lines * 2)
    state.lineSource = new Int32Array(lines * 2)
  }
  // Lines that follow each other in the source, with one line feed between two, are one piece of it: no copy is made.
  let joined = true
  let length = 0
  for (let at = from, line = 0; at < to; at += 2, line++) {
    const end = lineEnd(src, spans[at]!, spans[at + 1]!)
    if (line > 0) length++
    // A line that loses spaces before a line feed makes the content a copy.
    joined &&= at + 2 >= to ? true : end === spans[at + 1] && spans[at + 2] === end + 1 && src.charCodeAt(end) === LINE_FEED
    state.lineText[line] = length
    state.lineSource[line] = spans[at]!
    length += end - spans[at]!
  }
  state.src = src
  state.text = joined && to > from ? src.slice(spans[from], lineEnd(src, spans[to - 2]!, spans[to - 1]!)) : joinLines(src, spans, from, to)
  state.lineCount = lines
  if (length + 2 > state.tailDepth.length) {
    state.tailDepth = new Int32Array(length * 2 + 2)
    state.tailLowest = new Int32Array(length * 2 + 2)
  }
}
