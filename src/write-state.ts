// What one run of the writer holds (spec/0.2/writer.md): the lines written so far, the escapes
// and spellings the reparse asked for (C2-W-089), the facts of the sidecar and the losses.
import { pushAll } from './arrays.ts'
import type { SpanCuts } from './write-span-limit.ts'
import { LINE_COMMENT } from './write-tables.ts'
import type {
  CaptionNode, CodeBlockNode, CommentNode, DocumentNode, ImageNode, Inline, LinkNode, Node, ParagraphNode, SpanNode, TextNode
} from './ast.ts'
import { addFinding, type Diagnostic, type Findings } from './diagnostics.ts'
import { isSecondHalf } from './positions.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import type { ClaimSpeller } from './extensions/claims.ts'
import type { OpenerRuns } from './write-block-departure.ts'
import { CaretPairMemo } from './write-caret-memo.ts'
import type { Snapshot } from './write-passes.ts'
import type { SourceTableRows } from './write-layout-sidecar.ts'
import type { LinkSpellings } from './write-link-spellings.ts'
import type { LineBlanks } from './write-line-starts.ts'
import { LostNodes } from './write-lost-nodes.ts'
import type { Plan } from './write-plan.ts'
import { ModeSwitches } from './write-switches.ts'

/**
 * The sources `parseChunk` has seen since the last clear, with the tree of each short or repeated one. A tree is not held
 * through the rounds before it is asked again, which cost more in garbage collection (carve#6411); a repeat counts no parse.
 */
export interface ParseCache {
  trees: Map<string, DocumentNode | null>
  /** Changes when a charged read replaces or adds a reusable source. */
  version: number
  /** The characters of the sources whose trees are kept. */
  treeChars: number
  /** The last sources too long for `trees`, with their trees, newest first. */
  recent: [string, DocumentNode][]
  /** The source of the last lint round with its positioned tree, which the next round charges as its own parse. */
  ahead: [string, DocumentNode] | null
  /** Trees for the parses of sources `trees` no longer holds. */
  kept: KeptTrees
}

/** The trees of short sources, with and without positions; the characters count both. */
export interface KeptTrees {
  parsed: Map<string, DocumentNode>
  bare: Map<string, DocumentNode>
  chars: number
}

/** The facts of the sidecar that the writer reads (C2-L-046), by node. */
export interface WriterFacts {
  startOffset?: number
  endOffset?: number
  bare?: boolean
  fenced?: boolean
  hardBreakOpener?: boolean
  continuationLines?: number
  wraps?: readonly { line: number, path: string, offset: number, row?: number, col?: number }[]
  rawRef?: string
  optionSpelling?: Record<string, string>
  sourceFormat?: string
  headerRows?: number
}

/** Source data shared by the writes of nodes claimed from one parsed document. */
export interface AuthoredSource {
  source: string
  bytes: Uint8Array
  lines: readonly string[]
}

/** One node that did not read back, and how far the writer is in the ways to make it form. */
/** What a pass of the repair read and charged, so a later pass can stand in for it (write-passes.ts). */
export interface PassTrace {
  /** The switches its rounds read (`READ_*`). */
  reads: number
  /** The trials it handed to `logTrials`, in order. */
  logged: [TextNode, number][][]
  /** Where it found the trial log closed to a retest, as the number of `logged` entries before each check. */
  checks: number[]
  /** Its parses outside a kept probe: the source, and the tree where `parseChunk` keeps short ones (C2-W-133). */
  charges: [string, DocumentNode | null, boolean][]
  /** The parses of rounds a chain step stood in for (write-chain.ts): their count and their characters. */
  skipped: [number, number]
  /**
   * The nodes of `bracedAnyway` it found absent, and those whose add alone told a chain step's states apart
   * (write-chain.ts): a start that already holds one of them would change a read or a comparison.
   */
  braced: Set<Node>
  /** The trials it read `wholeTrials` for (C2-W-125), each with the writer as it stood there; null past their cap. */
  wholeTests: WholeTest[] | null
}

/** A trial a pass without `wholeTrials` read the switch for, which a pass with it would test (write-passes.ts). */
export interface WholeTest {
  state: Snapshot
  linkPlaced: Map<TextNode, Set<number>>
  work: Writer['work']
  parses: number
  /** `givesTree` for the trial, as the pass with the switch runs it. */
  gives: () => boolean
}

export interface Attempt {
  step: number
  escapes: [TextNode, number][]
}

/** Lines and placement that the source spelling phase owns. */
export interface PlanWriter {
  /** The lines of the blocks being written, without their line endings. */
  lines: string[]
  /** What the next line starts with instead of its prefix: the markers of the items it opens (C2-W-027). */
  lead: string | null
  /**
   * C2-B-003: the width of the pending lead in front of its innermost quote mark that the prefix of the continuation
   * lines does not have, so a body opened behind that mark does not count it.
   */
  leadSkip: number
  /** C2-W-044: the bare-dot item marker, with its attributes and space, waiting on this line. */
  bareDotLead: string | null
  /** Where each paragraph of the group being written starts: its line in `lines` and its column, as one number. */
  starts: Map<ParagraphNode, number>
  alignTables: boolean
  /** C2-W-005: the output starts with one blank line, because its first block reads differently on line 1 (C2-B-161). */
  blankFirst: boolean
  /** The tree under write stands without what its first write lost and reported (`write-without-losses.ts`). */
  besideLosses: boolean
  prewrittenAttributes: Node | null
  /** The term that opens the description list written last: its attribute line stands above the list (C2-W-117). */
  openingTerm: Node | null
  /** C2-I-118: images write the brackets of their alt text bare, for a group past the depth cap where they are text. */
  bareAlts: boolean
  /** C2-W-005: whether an alt text got another form than C2-W-097 names, which `nameAltForms` tests again in its group. */
  otherAltForm: boolean
  /** The blocks of the document root, each with the one before it: only there does a typed opener open a metadata block (C2-B-232). */
  topBlocks: ReadonlyMap<Node, Node | undefined>
  /** C2-W-155: the departures of every run of top-level lists, built once on first use (write-blocks.ts). */
  openerRuns: OpenerRuns | null
  /** C2-W-010: the plan is taken without the test of C2-W-088 kinds, after the rounds lost a node it keeps. */
  planKinds: boolean
  /** Why the plan left the last group to the repair, or null. */
  planWhy: string | null
  /** The plan of the group being written, while the writer plans it (write-plan.ts). */
  plan: Plan | null
  /** Source validation is fixed for a node during this write, even when planning rewrites its group. */
  extensionSources: Map<Node, { canonical: boolean; readsBack?: boolean }>
  /** Bytes of source parsed into this tree, supplied only by the formatter. */
  verifiedSourceBytes: Uint8Array | undefined
  /** The bytes of the sidecar's source, for the authored-block fallback of C2-W-088; null without a sidecar. */
  authored: Uint8Array | null
  /** Source lines shared by claimed-node writes, for C2-W-144 controls. */
  authoredLines: readonly string[] | null
  /** C2-W-088: the leaf blocks written with their authored content instead of their spelling, while that fallback tries them. */
  authoredLeaves: Map<Node, string>
  /** The line in `lines` where each of them starts. */
  authoredStarts: Map<Node, number>
  /** The bytes of `authored` that the matched source host of a leaf without a position holds. */
  authoredRanges: Map<Node, [number, number]>
  /** What stands before the lazy continuation lines of an authored paragraph, by line, while recovery keeps them. */
  lazyPrefixes?: Map<Node, Map<number, string>> | undefined
  /** A positionless top-level edit can move a leaf outside the range at its current index. */
  sourceTableRows?: SourceTableRows
  originalSlotContent?: (leaf: Node) => string | null
  /** Spelling of each leaf in the current repair attempt, to skip redundant authored rewrites. */
  trialSpellings: Map<Node, string> | null
  /** C2-W-161: whether the source fallback rejected a form that differs only in its effective plus form. */
  plusRejected: boolean
  /** Prototype: the frontmatter that stands first in the document and may use the bare opener (C2-B-161). */
  leadingFrontmatter: Node | null
}

/** Choices the repair changes before another spelling attempt. */
export interface RepairChoices {
  /** C2-W-088: the offsets in the value of a text node that take a backslash, in ascending order. */
  escapes: Map<TextNode, number[]>
  /** The spelling of a node that has more than one: 0 is the first choice of its clause. */
  forms: Map<Node, number>
  /** C2-W-069: the nodes braced only because their bare mark glued to the same mark before them in the last write. */
  glued: Set<Node>
  /** What the reparse has tried for a node that did not form: the step it is at, and the escapes of that step. */
  attempts: Map<Node, Attempt>
  /** While set, each backslash of `escapes` is written as `mark` and listed in `written`, in the order written. */
  escapeTrace: { mark: string, written: [TextNode, number][] } | null
  /**
   * By the lines a prune of the group gave, joined, the group and the lines it pruned (carve-js#5715). Keyed by text, so a
   * pass that takes a recorded pass's lines finds them too.
   */
  prunedFrom: Map<string, { group: readonly Node[], written: readonly string[] }>
  /** Braced kinds reported by this group's repair rounds. */
  reportedBraceKinds: Set<string>
  /** Star escapes placed by a reported C2-W-088 kind, which the final prune must keep. */
  reportedStarEscapes: Map<TextNode, Set<number>>
  /** C2-W-125 case eight: the links whose caret stays bare behind the escaped closers of a text note. */
  caseEightLinks: Set<Node>
  /** C2-W-088: the pairs behind a text `^[` whose leading caret this group writes bare. */
  noteCarets: ReadonlySet<Node>
  /** The group Stage B writes for the first time, until its first leading caret. */
  noteGroup: readonly Node[] | null
  /** The pairs of that group whose text starts with a caret behind a text `^[`. */
  notePairs: readonly (LinkNode | SpanNode)[]
  /** What `holdsCaretPair` found, by node; null where the test of a pending note lost a node, so every caret pair counts. */
  caretPairs: CaretPairMemo | null
  /** What the writes of one group switch, shared with the probes. */
  switches: ModeSwitches
  /** C2-W-123: the colon containers written without their closer, which a comment line ends with their last fence. */
  openColons: Set<Node>
  /** C2-I-118: the escapes the comparison placed at once behind capped openers, in the order the rounds would place them. */
  cappedRuns: [TextNode, number][]
  /** C2-W-088: false while a group is written again by rounds of the reported openers only. */
  kindRounds: boolean
  /** C2-W-088, C2-W-005: true while a group whose closer repairs gave no kind lost a node is written again with them. */
  closerKinds: boolean
  /**
   * C2-W-088, C2-W-125 case five: false while the rounds write the brackets of link text bare. The first round turns it
   * on where its parse asks for a change inside a link; the bare text reports its kinds otherwise (carve#6656).
   */
  linkFallback: boolean
  /** Whether a write of the rounds since `linkFallback` was turned off wrote a link. */
  sawLink: boolean
  /** The backslashes `linkFallback` added, which a repair that starts bare takes out first. */
  linkPlaced: Map<TextNode, Set<number>>
  /** C2-W-125: true while a group that every other form lost is written again keeping a trial that gives the tree. */
  wholeTrials: boolean
  /** C2-W-125: the trials of a `wholeTrials` pass, tested again together once the escapes behind them are placed. */
  trialLog: [TextNode, number][] | null
  /** C2-W-125: true once a `wholeTrials` pass tested its logged trials together, which it does once. */
  trialsRetested: boolean
}

/** One record of `lost` (the place) or of `lostKeys` (the key). */
export type LoggedLoss = readonly [node: Node, map: 'place', place: string | null] | readonly [node: Node, map: 'key', key: string]

/** Losses and trace data recorded across repair rounds. */
export interface RepairWriter {
  /** C2-W-145: the counts past the limit, which the tree holds cut while it is written. */
  spanCuts: SpanCuts | null
  /** C2-W-011: what could not be written, one entry per node and field. */
  losses: Findings
  /** The places each node with a loss was reported at: null for the node, or a field it has. */
  lost: LostNodes
  /** C2-W-136: the keys of `attrs` of a node that were reported and not written; the reparse check does not ask for them. */
  lostKeys: Map<Node, readonly string[]>
  /** What `lose` and `loseKey` added, in order, so a refused round takes it back. */
  lossLog: LoggedLoss[]
  /** C2-W-069, C2-W-070: the emphasis and strong nodes braced whatever their form. */
  bracedAnyway: Set<Node>
  /** What the pass being run read and charged (write-passes.ts), shared with its probes; null outside a pass. */
  pass: PassTrace | null
  /** The content key of each node `extendClosers` compared, kept for the rounds of one group. */
  contentKeys: Map<Node, string>
  /** C2-W-088: the result of each probe of the repair by the state it reads (write-check.ts), and an id of each node it read. */
  probes: Map<string, ProbeResult>
  nodeIds: Map<Node, number>
  /** The text nodes that stand in for markup in a probe, one per node they stand beside, so that a probe keeps their identity. */
  standIns: Map<Node, Map<string, TextNode>>
  /** C2-A-175: the pair text of each ruby or small caps it lost, and the stand-ins for its parentheses. */
  lostContent: Set<Node>
  /** Whether a content line written alone opens a block, by its text (write-check.ts). */
  lineOpens: Map<string, boolean>
  /** What stands around the node being written, where that node has no marks of its own (`write-inline.ts`). */
  edge: Edge | null
}

/** Authored source layout facts used while placing lines. */
export interface LayoutWriter {
  /** References whose layout facts carry authored source text. */
  rawReferences: Set<LinkNode | ImageNode>
  /** C2-L-020: the offsets in the value of a text node at which the fragment of a continuation row starts. */
  wrapPoints: Map<TextNode, number[]> | null
  /** C2-L-021: the nodes of a cell whose start is the start of the fragment of a continuation row. */
  wrapStarts: Set<Node> | null
  /** The blanks at the start of a line that are written in front of a node, although no parse reads them. */
  lineBlanks: LineBlanks
  /** The only block of a caption written as its text (write-flatten.ts), and the source last written for that text. */
  captionParts: Map<Node, { block: Node, part: string }>
  /** The single text run of a flattened code title, or an empty list for an omitted title. */
  plainTitles?: Map<CodeBlockNode, TextNode[]>
  /** C2-W-066: the tables written in a delimited form. A flattened cell is restored later, so the format cannot be asked again. */
  delimitedTables: Set<Node>
  /** C2-B-137: the line comments reported because the open container above reads them in. */
  readComments: Set<Node>
  /** The longest colon run among the fenced containers below a node (C2-W-039). */
  colonRuns: Map<Node, number>
  /** Whether emphasis (1) and strong (2) occur below a node (C2-W-070). */
  /** C2-L-034: whether each hard-break div read so far holds a soft break. */
  softBreakDivs: Map<Node, boolean>
  kindsBelow: Map<Node, number>
}

/** The charges of one write of a group (C2-W-133), in order. */
export interface WorkLog {
  /** Each parse with its source and tree, also where a kept tree stood in and nothing was charged; a number for characters without one. */
  charges: ([string, DocumentNode | null, boolean] | number)[]
  /** The most characters a test of the budget asked for beside what was charged. */
  reserve: number
  /** Whether a limit was reached, or a batch stood in for rounds that a second write would parse. */
  unrepeatable: boolean
}

/** Definitions, parse cache, and budget shared by the readback phase. */
export interface ReadbackState {
  /** Only the test writer skips local spelling probes. No public option maps to this field. */
  directSpelling: boolean
  extensions: readonly ExtensionDefinition[]
  spellClaimed: ClaimSpeller
  facts: Map<Node, WriterFacts> | null
  /** Rounds read references from the tree; other writes may keep their verbatim source. */
  verbatimRefs: boolean
  treeReferences: Set<Node>
  /** C2-I-098: the expansion of each term the document defines. */
  abbreviations: ReadonlyMap<string, string>
  /** Definition keys of the whole document, used while reparsing one written block. */
  linkKeys: ReadonlySet<string>
  /** The parses the writer made, for the test that the planned path makes none. */
  parses: number
  /** Parsed short blocks reused when no document-level definitions affect them. */
  parseCache: ParseCache
  /** The trees read back from sources written by prior groups. */
  readTrees: Map<string, DocumentNode>
  readTreeVersion: number
  /** Shared parse budget and charge counters for every group in the document. */
  work: {
    chars: number, limit: number, recoveryLimit?: number, spent: number, cap: number, source: number, written: number, rewritten: number
    /** What a write of a group charges, while a later write can take its result (write-mode-memo.ts). */
    log: WorkLog | null
    /** Whether a group kept a text whose lint escapes did not read back or fit the budget. */
    unsettledLint?: boolean
    /** `found` where texts behind a backtick of a destination or key could stay bare, and `bare` in the write that keeps them so. */
    targets: 'found' | 'bare' | undefined
  }
  /** Keyed links with a supplied href, whose target must match the first definition on reread. */
  keyedLinkHrefs: Set<LinkNode>
  /** One link per recent key, href and reference form for a cheap successful readback check. */
  referenceHrefSample: Map<string, LinkNode>
  /** C2-W-050: the tree holds a key value with a line feed, which the writer spells with a space. */
  lineFeedValues: boolean
  /** The parse of the group of blocks as it was last written (C2-W-089). */
  parsed: DocumentNode | null
  /** C2-W-075: the label of a collapsed reference whose content does not fold to its key, by the content written. */
  collapsedLabels: Map<Node, Map<string, string>>
  /** C2-W-075: the inline read of each collapsed label candidate inside its brackets, by the candidate. */
  labelReads: Map<string, Inline[]>
  /** The spellings of links the comparison being made asked for; null outside one (write-link-spellings.ts). */
  linkSpellings: LinkSpellings | null
  /** C2-W-002: the read-back results of the last sources a group wrote (write.ts `readsBack`), by source. */
  readBacks: Map<string, ReadBack[]>
}

/** The characters around a list of inline nodes, or a negative number for a mark or for nothing. */
export interface Edge {
  /** The character directly before the list, and the one before the braced comments there (C2-I-026). */
  last: number
  visible: number
  /** The character directly behind the list, and the one behind the braced comments there. Only a pair asks for them. */
  next: () => number
  following: () => number
  /** The list stands behind an opener or behind other content of its line, so it does not start a line (C2-I-023). */
  inLine: boolean
}

/** The edge of the content of a pair or a bracket, whose marks end what stands around it. */
export const BEHIND_OPENER: Edge = { last: -1, visible: -1, next: () => -1, following: () => -1, inLine: true }

export interface Writer extends PlanWriter, RepairChoices, RepairWriter, LayoutWriter, ReadbackState {

}

/** Readback also records parse charges in the active repair pass. */
export type ReadbackWriter = ReadbackState & Pick<RepairWriter, 'pass'>

/** Whether a source read back as `group`, with the setting the comparison read. */
export interface ReadBack {
  group: readonly Node[]
  lineFeedValues: boolean
  result: boolean
}

/** What one probe of the repair found: its result and the escapes it asked of the comparison, in order. */
export interface ProbeResult {
  found: boolean | null
  taken: [TextNode, number][]
  /** The escapes among `taken` that are content-start trials (`leadTrials` in write-check.ts). */
  leads?: [TextNode, number][]
}

export function createWriter(facts: Map<Node, WriterFacts> | null, alignTables: boolean,
  spellClaimed: ClaimSpeller = () => { throw new Error('Extension claim spelling service is unavailable') },
  extensions: readonly ExtensionDefinition[] = []): Writer {
  return {
    directSpelling: false,
    spanCuts: null,
    extensions,
    spellClaimed,
    lines: [], lead: null, leadSkip: 0, bareDotLead: null, escapes: new Map(), escapeTrace: null, prunedFrom: new Map(),
    reportedBraceKinds: new Set(),
    reportedStarEscapes: new Map(),
    forms: new Map(), glued: new Set(),
    bracedAnyway: new Set(), caseEightLinks: new Set(), noteCarets: new Set(), noteGroup: null, notePairs: [],
    caretPairs: new CaretPairMemo([], () => false),
    switches: new ModeSwitches(),
    openColons: new Set(), starts: new Map(),
    attempts: new Map(), facts, verbatimRefs: true, treeReferences: new Set(), rawReferences: new Set(), keyedLinkHrefs: new Set(),
    referenceHrefSample: new Map(), wrapPoints: null,
    wrapStarts: null, lineBlanks: new Map(), alignTables, blankFirst: false, besideLosses: false,
    losses: { entries: [], nodes: [] }, lost: new LostNodes(),
    captionParts: new Map(), delimitedTables: new Set(), readComments: new Set(),
    lostKeys: new Map(), lineFeedValues: false,
    lossLog: [], colonRuns: new Map(), kindsBelow: new Map(), softBreakDivs: new Map(),
    contentKeys: new Map(), abbreviations: new Map(), linkKeys: new Set(),
    parsed: null,
    prewrittenAttributes: null, openingTerm: null, bareAlts: false, otherAltForm: false,
    cappedRuns: [], kindRounds: true, closerKinds: false,
    linkFallback: true, sawLink: false, linkPlaced: new Map(), wholeTrials: false,
    trialLog: null, trialsRetested: false,
    topBlocks: new Map(),
    openerRuns: null, planKinds: false, planWhy: null, plan: null,
    parses: 0,
    parseCache: { trees: new Map(), version: 0, treeChars: 0, recent: [], ahead: null,
      kept: { parsed: new Map(), bare: new Map(), chars: 0 } },
    extensionSources: new Map(), verifiedSourceBytes: undefined, authored: null, authoredLines: null,
    authoredLeaves: new Map(), authoredStarts: new Map(), authoredRanges: new Map(),
    trialSpellings: null, plusRejected: false, collapsedLabels: new Map(),
    labelReads: new Map(), linkSpellings: null, readBacks: new Map(), readTrees: new Map(), readTreeVersion: 0,
    probes: new Map(), nodeIds: new Map(), standIns: new Map(), lostContent: new Set(), lineOpens: new Map(), edge: null,
    work: { chars: 0, limit: Infinity, spent: 0, cap: Infinity, source: 0, written: 0, rewritten: 0, log: null, targets: undefined },
    leadingFrontmatter: null, pass: null,
  }
}

const SPACE = 32
const TAB = 9

/** The length of `line` without the spaces and tabs at its end. */
function trimmedLength(line: string): number {
  let end = line.length
  while (end > 0 && (line.charCodeAt(end - 1) === SPACE || line.charCodeAt(end - 1) === TAB)) end--
  return end
}

/** C2-B-003: columns count code points, so a surrogate pair in a footnote key is one column. */
export function columns(text: string): number {
  let count = text.length
  for (let at = 1; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code >= 0xdc00 && code <= 0xdfff) {
      const high = text.charCodeAt(at - 1)
      if (high >= 0xd800 && high <= 0xdbff) count--
    }
  }
  return count
}

/** The columns a line can have in a place of `Writer.starts`. */
export const PLACE_COLUMNS = 8192

/** Notes where the paragraph `node` starts, for the test of its lines after a parse (C2-W-092). */
export function notePlace(w: PlanWriter, node: ParagraphNode, prefix: string): void {
  const head = w.lead ?? prefix
  const column = columns(head)
  if (column < PLACE_COLUMNS) w.starts.set(node, w.lines.length * PLACE_COLUMNS + column)
}

const SURROGATE = /[\uD800-\uDFFF]/

/** The offset in UTF-16 units of the code point `column` of `line`. */
export function columnOffset(line: string, column: number): number {
  if (!SURROGATE.test(line)) return Math.max(0, Math.min(column, line.length))
  let at = 0
  for (let left = column; left > 0 && at < line.length; left--) at += isSecondHalf(line, at + 1) ? 2 : 1
  return at
}

/** `text` without the spaces and tabs at its end. */
export function trimEnd(text: string): string {
  return text.slice(0, trimmedLength(text))
}

/** Writes one line behind the pending lead or `prefix`. C2-W-021: an empty line has no spaces of its prefix either. */
export function emit(w: PlanWriter, prefix: string, text: string): void {
  const head = w.lead ?? prefix
  w.lead = null
  w.leadSkip = 0
  w.bareDotLead = null
  w.lines.push(text === '' ? trimEnd(head) : head + text)
}

/** Writes the lines of `text`: the first behind the lead or `prefix`, the others behind `prefix` and `indent`. */
export function emitLines(w: PlanWriter, prefix: string, indent: string, text: string): void {
  let start = 0
  let inner = prefix
  for (;;) {
    const end = text.indexOf('\n', start)
    emit(w, inner, end < 0 ? text.slice(start) : text.slice(start, end))
    if (end < 0) return
    start = end + 1
    // C2-W-059, C2-B-138: a comment-only line stands at the column of the leaf that holds it, not at its content column.
    inner = text.startsWith(LINE_COMMENT, start) ? prefix : prefix + indent
  }
}

/** C2-W-136: the key at `index` of the `attrs` of `node` has no spelling beside the field that writes the same key. */
export function loseKey(w: RepairWriter, node: Node, index: number, key: string): void {
  if (w.lostKeys.get(node)?.includes(key) === true) return
  logLoss(w, [node, 'key', key])
  const message = `Carve source cannot spell the key ${key} in the attrs of a ${node.type} node beside the table fields that write it`
  const entry: Diagnostic = { code: 'field-unspellable', severity: 'warning', channel: 'render-loss', message }
  addFinding(w.losses, node, entry)
  w.losses.steps ??= new Map()
  w.losses.steps.set(entry, `/attrs/keyValues/${index}`)
}

/** C2-W-075: the verbatim text of a reference as the sidecar records it, where the writer may take it now. */
export function recordedRaw(w: ReadbackWriter, node: Node): string | undefined {
  if (!w.verbatimRefs || !('key' in node) || node.key === undefined || w.treeReferences.has(node)) return undefined
  return w.facts?.get(node)?.rawRef
}

/** Whether `node` is in `bracedAnyway`; a pass notes a node it finds absent, which a later member would change. */
export function isBracedAnyway(w: RepairWriter, node: Node): boolean {
  if (w.bracedAnyway.has(node)) return true
  w.pass?.braced.add(node)
  return false
}

/** The loss of `node` as a whole, or of its `field`. */
export function lossOf(node: Node, field: string | null): Diagnostic {
  const message = field === null
    ? `Carve source cannot spell a ${node.type} node here`
    : field === '' ? `Carve source cannot spell the fields of a ${node.type} node here`
      : `Carve source cannot spell the field ${field} of a ${node.type} node here`
  const code = field === null ? 'structure-unspellable' : 'field-unspellable'
  return { code, severity: 'warning', channel: 'render-loss', message }
}

/** Adds `loss` to the record it names and to the undo log. */
export function logLoss(w: RepairWriter, loss: LoggedLoss): void {
  w.lossLog.push(loss)
  const [node, map] = loss
  if (map === 'place') w.lost.add(node, loss[2])
  else w.lostKeys.set(node, [...w.lostKeys.get(node) ?? [], loss[2]])
}

/** Whether `node` itself is reported as lost, not only one of its fields. */
export function isLostWhole(w: Pick<RepairWriter, 'lost'>, node: Node): boolean {
  return w.lost.holds(node, null)
}

/** The nodes that lose their blocks and stay. Any other lost node is not written, and none of its fields is. */
const KEEPS_FIELDS: ReadonlySet<Node['type']> = new Set(['table_cell', 'caption'])

/** C2-W-011, C2-W-117: records that `node`, or its field `field`, could not be written. One entry per node and field. */
export function lose(w: RepairWriter, node: Node, field: string | null): void {
  // A field the node does not have is reported at the node.
  const place = field !== null && Object.hasOwn(node, field) ? field : null
  if (w.lost.holds(node, place)) return
  if (place !== null && !KEEPS_FIELDS.has(node.type) && isLostWhole(w, node)) return
  logLoss(w, [node, 'place', place])
  const entry = lossOf(node, field)
  addFinding(w.losses, node, entry)
  if (place !== null) {
    w.losses.steps ??= new Map()
    w.losses.steps.set(entry, `/${place}`)
  }
}

/** Records a difference the parse of the written lines shows. A node that lost a field differs by it, so that is no loss of the node. */
export function loseUnread(w: RepairWriter, node: Node, field: string | null): void {
  if (field !== null || !w.lost.has(node)) lose(w, node, field)
}

// The paragraphs that stand for the blocks of a caption while it is written.
const JOINED_CAPTIONS = new WeakSet<Node>()

/** Whether the text of the blocks of `caption` stands in their place. */
export function isJoinedCaption({ children }: CaptionNode): boolean {
  return children[0] !== undefined && JOINED_CAPTIONS.has(children[0])
}

/** Marks `paragraph` as the text of the blocks of a caption. */
export function markJoinedCaption(paragraph: ParagraphNode): void {
  JOINED_CAPTIONS.add(paragraph)
}

// Marks an entry of an extension whose fallback stands in the source, not one whose source form reads back as something else.
const FALLBACK_LOSSES = new WeakSet<Diagnostic>()

/** C2-A-175: loses the extension `node`, whose fallback is written in its place. */
export function loseToFallback(w: RepairWriter, node: Node): void {
  const before = w.losses.entries.length
  lose(w, node, null)
  const entry = w.losses.entries[before]
  if (entry !== undefined) FALLBACK_LOSSES.add(entry)
}

/** The loss of an extension whose fallback was placed before the write. */
export function fallbackLoss(node: Node): Diagnostic {
  const entry = lossOf(node, null)
  FALLBACK_LOSSES.add(entry)
  return entry
}

export function holdsFallback(entry: Diagnostic): boolean {
  return FALLBACK_LOSSES.has(entry)
}

// The report of a whole table that stands for the comments in front of it, which are named where something else is lost too.
const COMMENTS_IN_FRONT = new WeakMap<Diagnostic, readonly CommentNode[]>()

/** Reports `table` as a whole for the `comments` that its source holds in front of it. */
export function loseToComments(w: RepairWriter, table: Node, comments: readonly CommentNode[]): void {
  const before = w.losses.entries.length
  lose(w, table, null)
  const entry = w.losses.entries[before]
  if (entry !== undefined) COMMENTS_IN_FRONT.set(entry, comments)
}

export function commentsInFront(entry: Diagnostic): readonly CommentNode[] | undefined {
  return COMMENTS_IN_FRONT.get(entry)
}

/** A point in the losses of `w` that `rollBackLosses` returns to. */
export interface LossMark {
  entries: number
  log: number
}

export function markLosses(w: RepairWriter): LossMark {
  return { entries: w.losses.entries.length, log: w.lossLog.length }
}

/** Takes back every loss reported after `mark`, without copying the losses of the whole document. */
export function rollBackLosses(w: RepairWriter, mark: LossMark): void {
  w.losses.entries.length = mark.entries
  w.losses.nodes.length = mark.entries
  while (w.lossLog.length > mark.log) {
    const [node, map, item] = w.lossLog.pop()!
    if (map === 'place') w.lost.drop(node, item)
    else dropKey(w.lostKeys, node, item)
  }
}

function dropKey(keys: RepairWriter['lostKeys'], node: Node, key: string): void {
  const kept = keys.get(node)?.filter((each) => each !== key) ?? []
  if (kept.length === 0) keys.delete(node)
  else keys.set(node, kept)
}

/** Copies the losses reported after `mark`; the returned function reports them again once they were rolled back. */
export function keepLosses(w: RepairWriter, mark: LossMark): () => void {
  const entries = w.losses.entries.slice(mark.entries)
  const nodes = w.losses.nodes.slice(mark.entries)
  const log = w.lossLog.slice(mark.log)
  return () => {
    pushAll(w.losses.entries, entries)
    pushAll(w.losses.nodes, nodes)
    // A copy of each, since `write-passes.ts` keeps one cell for each item of the log.
    for (const [node, map, item] of log) logLoss(w, map === 'place' ? [node, map, item] : [node, map, item])
  }
}
