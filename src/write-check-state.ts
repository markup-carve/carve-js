// State of one writer repair comparison and its requested changes.
import type { Node, TextNode } from './ast.ts'
import type { AttributeMemo } from './attributes.ts'
import type { SignRun } from './write-sign-runs.ts'
import type { SpelledCells } from './table-grid.ts'
import type { Writer } from './write-state.ts'

/** The last brace of a parsed text read up to `offset`, and where its attribute block ends. */
export interface AttributeText {
  text: Node
  offset: number
  open: number
  end: number
  /** The brace took its backslash, which frees every node the block took. */
  repaired: boolean
  memo: AttributeMemo
}

/** One comparison of written blocks with their parse: what it asks the next write to change. */
export interface Check {
  w: Writer
  /** Stage B applies one ordered table row per missing node in the bare comparison. */
  stageB: boolean
  /** The Stage B parse already matches the supplied group. */
  readsBack: boolean
  /** C2-W-088: a repetition round of the kind rescue, where rows one and five also reach placements the bare comparison does not. */
  rescueRound: boolean
  escapes: [TextNode, number][]
  /** Escapes of an earlier round that did not help and are taken back (C2-W-088). */
  retracted: [TextNode, number][]
  /** The escapes among `escapes` that a node which did not form asked for, which the test of C2-W-088 decides. */
  trials: [TextNode, number][]
  /** The escapes asked for and the escapes taken back, by text node, for the test whether an offset is escaped. */
  marks: Map<TextNode, Map<number, boolean>>
  forms: Node[]
  respelled: Set<Node>
  /** A block read back as another block, so the blocks behind it were not compared one by one. */
  misaligned: boolean
  /** C2-B-067, C2-W-124: the blocks hold a lost list or node that other blocks are read from, so the texts alone tell what to repair. */
  settlesByText: boolean
  /**
   * C2-W-088: the first byte of the nodes under comparison where these are the lines of a list that no term opens, found
   * by their text (`comparePlaced`). Null elsewhere.
   */
  places: ReadonlyMap<Node, number> | null
  /** What no change repairs. It is reported when a round asks for no change. */
  losses: [Node, string | null][]
  /** Cached shape comparison for this readback; text fields are judged only after its nodes survive. */
  structureMatches: boolean | null
  /** The blocks whose current source this check parsed. */
  group: readonly Node[] | null
  /** The blocks read from that source. */
  readback: readonly Node[] | null
  /** The flags the content under comparison was written with: in a table cell, inside emphasis, inside strong. */
  flags: number
  /** C2-A-093: the counts that the marks of the table under comparison spell, in the tree and in its parse. */
  spelled: SpelledCells | null
  parsedSpelled: SpelledCells | null
  /** The run of smart punctuation that was read last. */
  signRun?: SignRun
  /** The leaf under comparison where a blank line splits it and its other blocks are known (`withoutBlankParagraphs`). */
  splitLeaf: Node | null
  /** The node whose inline content is under comparison. */
  owner: Node | null
  /** The escapes among `escapes` that open a run of escapes in one round (`extendChains`), with the construct each one stops. */
  chains: [TextNode, number, Node][]
  /** The written group the parse under comparison was made of, or null in a probe of part of it. */
  source: string | null
  /** The lines of `source`, split when a comparison first asks for them. */
  sourceLines: readonly string[] | null
  /** The line of the parse on which the written group starts, or null where the parse is one of part of it. */
  firstLine: number | null
  /** The UTF-8 bytes of `source`, read when an offset of the parse is checked against it. */
  bytes: Uint8Array | null
  /** Whether `source` uses ASCII offsets; checked once for all content in this group. */
  ascii: boolean | null
  /** C2-W-088: the escapes among `escapes` that make a line opener text, by text node. */
  lineEscapes: Map<TextNode, Set<number>>
  /** C2-W-088: block openers inside a line, which take their own escape and no kind. */
  ownEscapes: Map<TextNode, Set<number>>
  /** The text whose start the parse read as a task box (`escapeTaskBox`). */
  boxed: TextNode | null
  /** C2-W-088: the escapes a line that opened a block asks for, placed after the round's line openers. */
  openedLines: { escape: [TextNode, number], construct: boolean }[]
  /** A delimiter inside the content under comparison took a backslash because it closed the content early. */
  cut: boolean
  /**
   * The trials among `trials` that escape the first character of the content of a node (`escapeContentStart`), also
   * where a probe of an outer content asked for them: the round tests each one in its context (`dropIdleLeads`).
   */
  leadTrials: Set<[TextNode, number]>
  /** The trials among `trials` that escape a backtick a probe found opening a code span. */
  codeTrials: Set<[TextNode, number]>
  /** Escapes of a closer that ended a node early (C2-W-125, case five); in a probe round they give no kind (C2-W-088). */
  closers: Set<[TextNode, number]>
  /** The escapes among `closers` on a bracket of the label of a node (`escapeBracket`), by text node and offset. */
  labelBrackets: Map<TextNode, Map<number, [TextNode, number]>>
  /**
   * C2-W-125, case one: a brace in the content of a tree node that the parse read on past its closer. A span on the
   * tree node's own opener is that node (C2-W-088), so the backslash gives no kind.
   */
  readOn: Set<[TextNode, number]>
  /** C2-W-088: the texts on whose bare `[` the closer of a link closed instead, so that the parse opened the link there. */
  takenOpeners: Set<TextNode>
  /** C2-W-125, case one: the escapes of the last `{m` of a content, which took the closer of its owner. */
  ownerOpeners: Set<[TextNode, number]>
  /** C2-W-088: where a text whose closer ended its node early starts in `source`, in bytes, and the flags it was written with. */
  textStarts: Map<TextNode, { byte: number, flags: number }>
  /** The closers among `closers` that ended a braced emphasis or strong early, each with that node (C2-W-093). */
  earlyClosers: [Node, [TextNode, number]][]
  /** The inline nodes around the content under comparison, innermost last, each as its list and its place there. */
  around: [readonly Node[], number, number][]
  /** Escapes of a construct a probe found running over the closers around its node: reported, so no trial (C2-W-088). */
  reported: Set<[TextNode, number]>
  /** The escapes of the openers of constructs the parse holds and the tree does not (C2-W-088). */
  constructs: Set<[TextNode, number]>
  /** Escapes C2-W-125 rows one and five place in the bare round (carve#7900): a construct reported there keeps its kind. */
  bareRows: Set<[TextNode, number]>
  /** C2-W-125, row one: the last content brace of a missing node, asked for in a rescue round, with that node. */
  contentBraces: Map<[TextNode, number], Node>
  /**
   * Escapes of a closing mark at the start of the text behind a node that took that text into its content (C2-W-093),
   * each with the node or text where a reported opener would repair it instead.
   */
  behind: Map<[TextNode, number], Node>
  /** C2-W-125, case six: escapes of a text character directly behind a node that would lengthen it; they give no kind (C2-W-088). */
  lengthening: Set<[TextNode, number]>
  /** Lengthening escapes behind paired spans can be C2-W-125 trials beside reported constructs. */
  pairedLengthening: Set<[TextNode, number]>
  /** C2-I-118: the capped openers this round escaped, each with its text and the end of its construct there. */
  capped: [TextNode, number, number][]
  /** C2-W-125, case eight: a text `^[` kept bare while its early closer took the backslash in this round. */
  earlyCloser: boolean
  /** C2-W-125, case eight: the text `^[` whose early closer this round already escaped, by text node. */
  notesDone: Map<TextNode, Set<number>>
  /** The index of the last node of a sequence that holds a caret pair a pending note lets form, or -1. */
  lastCaretPair: Map<readonly Node[], number>
  /**
   * In a probe of the content of an inline footnote whose parse in its context holds no caret pair, that note: a caret
   * pair the probe reads opens nothing there (C2-I-089).
   */
  note: Node | null
  /** The parsed list and the place in it of the node under respelling, for the test of `note`. */
  parsed: readonly Node[]
  parsedAt: number
  /** The offset in the parsed text at `parsedAt` where the comparison stopped. */
  parsedOffset: number
  /** The attribute block read last in a parsed text (`attributeTextAround`). */
  attributeText: AttributeText | null
  /** In a probe: a node around the probed content, outside `around`, can form (`noneForms`). */
  formsAround: boolean
  /** The first node of the inline content under comparison at which its comparison stopped (`reportUnheld`). */
  stopNode: Node | null
  /** No construct of the parse that opens behind `stopNode` starts before this byte. */
  stopByte: number
  /** Prefix of the current inline list already counted for line resynchronization. */
  breakPrefix: { nodes: readonly Node[], end: number, breaks: number,
    escapes: number, forms: number, flags: number } | null
  /** Per leaf content, whether its texts hold a quoted attribute value, read once when a repair depends on it. */
  quotedValues: Map<readonly Node[], boolean>
  /** Per inline list and mark, whether its own text before node `end` holds an opener for `openerBefore` (C2-W-010: read once). */
  openersBefore: Map<readonly Node[], Map<string, { end: number, found: boolean }>>
  /** Per inline list and mark, the last node whose text holds the mark for `markBehind` (C2-W-010: read once). */
  lastMarks: Map<readonly Node[], Map<string, number>>
  /** C2-W-040: the content under comparison is a container title, whose markup quotes take a backslash. */
  inTitle: boolean
  /** The content under comparison stands at a content column, where a list marker interrupts a paragraph (C2-W-092). */
  atContentColumn: boolean
  /** Text scanned for note openers in this comparison; a retraction makes it eligible again. */
  noteScan: { nodes: readonly Node[], end: number, retracted: number } | null
}

export function createCheck(w: Writer, stageB = false, rescueRound = false): Check {
  return {
    w, stageB, rescueRound, readsBack: false, escapes: [], retracted: [], trials: [], marks: new Map(), forms: [], respelled: new Set(),
    misaligned: false, settlesByText: false, places: null, losses: [], structureMatches: null, group: null, readback: null, flags: 0,
    spelled: null, parsedSpelled: null, splitLeaf: null, owner: null, chains: [], source: null, sourceLines: null, firstLine: null,
    bytes: null, ascii: null,
    lineEscapes: new Map(), ownEscapes: new Map(),
    boxed: null, openedLines: [],
    cut: false, codeTrials: new Set(), leadTrials: new Set(), closers: new Set(), labelBrackets: new Map(), textStarts: new Map(),
    readOn: new Set(), takenOpeners: new Set(), ownerOpeners: new Set(), earlyClosers: [], around: [],
    reported: new Set(), bareRows: new Set(), contentBraces: new Map(), inTitle: false, atContentColumn: false,
    constructs: new Set(), behind: new Map(), lengthening: new Set(), pairedLengthening: new Set(), capped: [],
    earlyCloser: false, notesDone: new Map(), lastCaretPair: new Map(), note: null,
    parsed: [], parsedAt: 0, parsedOffset: 0, attributeText: null,
    formsAround: false, stopNode: null, stopByte: 0, breakPrefix: null, noteScan: null,
    quotedValues: new Map(), openersBefore: new Map(), lastMarks: new Map(),
  }
}

/** The number of changes the comparison has asked for so far. */
export function changes(c: Check): number {
  return c.escapes.length + c.forms.length + c.retracted.length
}

/**
 * The text `value` that stands in a probe for markup beside `anchor`, as the word before a content. A probe below
 * may escape it, so a probe made again must see the same node, or its result names a node no longer written.
 */
export function standIn(w: Pick<Writer, 'standIns'>, anchor: Node, role: string, value: string): TextNode {
  const roles = w.standIns.get(anchor) ?? new Map<string, TextNode>()
  w.standIns.set(anchor, roles)
  const name = `${role} ${value}`
  const known = roles.get(name)
  if (known !== undefined) return known
  const node: TextNode = { type: 'text', value }
  roles.set(name, node)
  return node
}
