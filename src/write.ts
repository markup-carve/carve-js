// The canonical writer (spec/0.2/writer.md): a tree, and optionally the sidecar that was returned
// with it, as Carve source (C2-W-001). Blocks that a blank line separates are written and tested
// on their own (C2-W-089), so one block is written again only for its own escapes.
export { nodeAt } from './ast.ts'
export { sameLines } from './write-plan-group.ts'
export { readsBack, writerEqual } from './write-plan-readback.ts'
export {
  beyondSourceDepth, compareGroup, dropEscapes, MAX_PAIR_ROUNDS,
  repairGroup, restoreGroup, saveGroup, writeOrdinaryGroup, writeSimpleSpanForest
} from './write-repair-group.ts'
export { refuseRepair, resetLines } from './write-repair-state.ts'
import { holdsRunsBehindKeys } from './write-cell-backticks.ts'
import { pushAll } from './arrays.ts'
import { BLANK_IN_CONTAINERS, CODE_MARK, NEXT_LINE_CONTROL, QUOTE_CHAIN } from './write-tables.ts'
import { CarveError } from './error.ts'
import { treesEqual } from './ast-json.ts'
import { buildSource } from './ast-blocks.ts'
import { validateTree } from './ast-validate.ts'
import {
  type CommentNode, type DocumentNode,
  type InlineExtensionNode, isRecord, type Node,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import type { ClaimSpeller } from './extensions/claims.ts'
import { NO_SCOPE, scopeOfTree, type SourceScope } from './source-scope.ts'
import { holdsLineFeedValue } from './write-attributes.ts'
import { blankLinesBetween, followingAttributes, topPredecessors, writeBlocks } from './write-block-sequence.ts'
import { usesHardBreakOpener } from './write-hard-break-div.ts'
import { CaretPairMemo } from './write-caret-memo.ts'
import { readsBackInItem } from './write-block-openers.ts'
import { parseWritten } from './write-check.ts'
import { writerDiagnostics } from './write-diagnostics.ts'
import { combineStats, repairCodeLineFeeds } from './write-code-line-feed.ts'
import type { SplitMarks } from './write-cell-marks.ts'
import { holdsUnreadable } from './write-unreadable.ts'
import { flattenSlots, losesCellBlocks } from './write-flatten.ts'
import { groupEnd } from './write-group-shape.ts'
import { validateLayout } from './layout-validate.ts'
import { readAbbreviations, readLayout, SourceTableRows } from './write-layout-sidecar.ts'
import { clearGroupChoices, restoreEarlyState, saveEarlyState } from './write-plan-group.ts'
import { groupEqual, readsBack, resetRewriteCache } from './write-plan-readback.ts'
import { restoreGroup, saveGroup } from './write-repair-group.ts'
import { groupNodes, refused, repairBudget, resetLines, WORK_FACTOR, WORK_FLOOR, writeShieldedGroup } from './write-repair-state.ts'
import { referenceHrefLosses, withSourceAlts } from './write-source-links.ts'
import { coreReadback, sourceSpelling } from './write-extension-source.ts'
import { PlacedFallbacks, refusePlaces } from './write-source-places.ts'
import { isInlineSourceAt, type SourceForms, unreadSources, withoutShiftedSources } from './write-source-readback.ts'
import { loseSpanCuts, SpanCuts } from './write-span-limit.ts'
import { addSpanMarks } from './write-spans.ts'
import { withoutLineComments } from './write-line-block-comments.ts'
import { hasNestedBracketText } from './write-pairs.ts'
import { splitLineBlocks } from './write-split-lines.ts'
import { type AuthoredSource, createWriter, lose, markLosses, type ReadbackWriter, type Writer, type WriterFacts } from './write-state.ts'
import { tableFormat } from './write-table.ts'
import { TableRepair, writtenChildren } from './write-table-repair.ts'
import { declarationLosses, joinOf, loseChangedTexts, loseLineEnds, losePartsAsOne, placesNamed } from './write-text-losses.ts'
import { spaceSnippetBreaks } from './write-snippet-lines.ts'
import { escapeLiveText, withoutLiveText } from './write-live-text.ts'
import { withoutStrayCode } from './write-stray-code.ts'
import { type LineEndLosses, trimLineEnds } from './write-trim.ts'
import { writableTree } from './write-writable.ts'
import { loseAttributeLines } from './write-line-end-cr.ts'
import { loseCaptions } from './write-lost-captions.ts'
import { withFilledBodies } from './write-empty-bodies.ts'
import { withEmptyHeadings } from './write-empty-headings.ts'
import { withoutLostTitles } from './write-lost-titles.ts'
import { type GroupSteps, writeGroupBesideLosses } from './write-without-losses.ts'
import { withLossReports } from './write-split-text.ts'
import { type Unwritten, unwrittenFields, withoutUnwritten, withUnhostedLosses } from './write-unhosted-fields.ts'
import { append } from './append.ts'
/** One entry of a sidecar, as far as the writer reads it (C2-L-009, C2-L-046). */
export interface LayoutEntry extends WriterFacts {
  path: string
}

export interface WriteOptions {
  extensions?: readonly ExtensionDefinition[]
  /** The sidecar of the tree (C2-L-004). Its node entries are read, and its source for C2-W-144. */
  layout?: { nodes: readonly LayoutEntry[], source?: string, encoding?: string }
  /** C2-W-068: pads the cells of each column of a pipe table to one display width. */
  alignTables?: boolean
  /**
   * C2-W-002: parses each written group of blocks once more and compares it with the tree. A group
   * that does not read back is written again by the repair of C2-W-089. On for `write` and
   * `writeWithDiagnostics` unless it is `false`; `format` writes the tree of its own parse with it off.
   */
  check?: boolean
}

/** How the writer finds its escapes: by the plan (write-plan.ts), by the repair, or both, comparing them. */
export type WriterPath = 'plan' | 'repair' | 'both'

/** What a write reports about its own path, for the tests and the gates. */
export interface WriterStats {
  planned: number
  repaired: number
  /** Groups whose plan and repair wrote different lines, in `both`. */
  differences: string[]
  /** Why each group the plan did not decide was repaired, by reason, and one place of each reason. */
  reasons: Map<string, number>
  samples: Map<string, string>
  parses: number
  /** The characters of each repaired group and the characters its repair parsed. */
  work: [number, number][]
  /** The line-feed losses a `LossBudget` left out. */
  droppedLosses?: number
  /** Whether a lint escape was given up for the group around it. */
  unsettledLint?: boolean
  movedLosses?: number // the losses that only `reportMovedText` found
  leftOut?: ReadonlySet<string> // the places of the extensions whose fallback is written for their source
  /** The places of the texts that a loss names and that were written as one with the texts beside them. */
  joinedTexts?: readonly string[]
}

/** What an import keeps of the writer's losses (C2-H-204, C2-H-205): the codes it leaves out, and how many it keeps. */
export interface LossBudget {
  allowed: ReadonlySet<string>
  /** How many more losses the import keeps; the line-feed losses behind them are counted, not spelled. */
  keep: number
}

export interface WriterRun {
  path: WriterPath
  check: boolean
  stats: WriterStats
  /** The texts and comments whose changes `reportMovedText` has already named. */
  compared?: Set<Node>
  /** The nodes in a caption below a lost block that only their caption alone names (write-lost-captions.ts). */
  inCaptions?: Set<Node>
  joined?: Set<Node> // the texts that are written as one with the texts beside them
}

export interface WriteOutput {
  source: string
  /** C2-W-011: what the writer could not write, in the render-loss channel. */
  diagnostics: Diagnostic[]
}

/** C2-W-133, C2-W-134: a source-only writer cannot return a result that needs a loss report. */
export class CarveWriteError extends CarveError {
  override readonly name = 'CarveWriteError'
  readonly diagnostics: readonly Diagnostic[]

  constructor(diagnostics: readonly Diagnostic[]) {
    super('the writer cannot return this source without a loss report')
    this.diagnostics = diagnostics
  }
}

/** C2-W-133, C2-W-134: losses that a source-only writer cannot return silently. */
export function writerHasLoss(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((entry) => entry.code === 'writer-refused' || entry.code === 'structure-unspellable' ||
    entry.code === 'field-unspellable')
}

/** Spell a claimed node in the scope that the parse supplied to the writer. */
export const spellClaimedNode: ClaimSpeller = (node, scope, authoredSource) => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [node] }
  const read = scopeOfTree(node, scope)
  if (authoredSource === null) {
    return { source: read === NO_SCOPE ? write(document) : writeWithLinkKeys(document, read.linkKeys, read.abbreviations), readBack: null }
  }
  const { output, stats } = writeTreeWithStats(document, undefined, 'plan', true, read === NO_SCOPE ? undefined : read.linkKeys,
    authoredSource.source, undefined, undefined, read === NO_SCOPE ? undefined : read.abbreviations, authoredSource)
  if (writerHasLoss(output.diagnostics)) throw new CarveWriteError(output.diagnostics)
  const { source } = output
  const settled = stats.repaired === 0 && stats.unsettledLint !== true
  return { source, readBack: settled ? () => buildSource(source, true).document.children : null }
}

/** How far the wraps of one text node have been read: a byte offset of its value and the string offset of it. */
function lastBlock(nodes: readonly Node[], from: number, to: number, list: Node | null): Node | null {
  for (let at = to - 1; at >= from; at--) if (nodes[at]!.type !== 'comment') return nodes[at]!
  return list
}

function addLines(out: string[], lines: readonly string[], blanks: number): void {
  for (let blank = 0; blank < blanks; blank++) out.push('')
  for (const line of lines) out.push(line)
}

interface RepeatedGroup {
  lines: string[]
  chars: number
  spent: number
  rewritten: number
  parses: number
  work: [number, number][]
}

/** A source-identical paragraph has the same tree and layout facts only when all three agree here. */
function repeatableParagraph(w: Pick<Writer, 'extensions' | 'linkKeys' | 'abbreviations' | 'blankFirst' | 'authored' | 'work'>,
  nodes: readonly Node[], from: number, end: number): Node | null {
  const node = nodes[from]
  if (end !== from + 1 || node?.type !== 'paragraph' || nodes[from - 1]?.type !== 'paragraph' ||
    nodes[end]?.type !== 'paragraph') return null
  if (w.extensions.length > 0 || w.linkKeys.size > 0 || w.abbreviations.size > 0 || w.blankFirst ||
    w.authored === null || w.authored.length !== w.work.source) return null
  return node
}

function repeatedGroupKey(w: Pick<Writer,
  'extensions' | 'linkKeys' | 'abbreviations' | 'blankFirst' | 'authored' | 'work' | 'facts' | 'lost'>,
  nodes: readonly Node[], from: number, end: number): string | null {
  const node = repeatableParagraph(w, nodes, from, end)
  const authored = w.authored
  if (node === null || authored === null) return null
  const start = node.pos?.startOffset
  const stop = node.pos?.endOffset
  if (start === undefined || stop === undefined || stop <= start || stop - start > 4096) return null
  const bytes = authored.subarray(start, stop)
  let source = ''
  for (const byte of bytes) {
    if (byte > 127) return null
    source += String.fromCharCode(byte)
  }
  const below = groupNodes([node])
  if (below.some((part) => {
    const facts = w.facts?.get(part)
    return facts?.wraps !== undefined || facts?.continuationLines !== undefined || w.lost.has(part)
  })) return null
  const facts = below.map((part) => w.facts?.get(part) ?? null)
  const tree = JSON.stringify(node, (key: string, value: unknown) => key === 'pos' ? undefined : value)
  const layout = JSON.stringify(facts, (key: string, value: unknown) =>
    key === 'path' || key === 'startOffset' || key === 'endOffset' ? undefined : value)
  return `${source}\0${tree}\0${layout}`
}

function reuseRepeated(w: Writer, run: WriterRun, known: RepeatedGroup): boolean {
  const bytes = known.lines.reduce((total, line) => total + line.length + 1, 0)
  const budget = Math.max(WORK_FLOOR, Math.max(w.work.source, w.work.written + bytes) * WORK_FACTOR)
  if (w.work.spent + known.spent >= budget || w.work.rewritten + known.rewritten >= budget) return false
  clearGroupChoices(w)
  w.lines = known.lines
  w.work.chars += known.chars
  w.work.spent += known.spent
  w.work.rewritten += known.rewritten
  w.parses += known.parses
  append(run.stats.work, known.work)
  run.stats.planned++
  return true
}

function writeGroupWithReports(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const steps = groupSteps()
  const mark = markLosses(w)
  const end = writeGroupBesideLosses(w, { steps, run, document, from, first })
  if (run.check && w.losses.entries.length > mark.entries && !refused(w)) {
    loseAttributeLines(w, document.children.slice(from, end), (node) => followingAttributes(w, node))
    loseCaptions(w, { steps, run, document, from, first, end, mark })
  }
  return end
}

function writeRepeatedGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number,
  repeated: Map<string, RepeatedGroup>): number {
  const end = groupEnd(w, document.children, from)
  const key = repeated.size > 0 ? repeatedGroupKey(w, document.children, from, end) : null
  const known = key === null ? undefined : repeated.get(key)
  if (known !== undefined && reuseRepeated(w, run, known)) return end
  const chars = w.work.chars
  const spent = w.work.spent
  const rewritten = w.work.rewritten
  const parses = w.parses
  const workEntries = run.stats.work.length
  const losses = w.losses.entries.length
  const parseVersion = w.parseCache.version
  const readVersion = w.readTreeVersion
  const result = writeGroupWithReports(w, run, document, from, false)
  // A new kept source can change the charge of a later repair even when the group source is the same.
  if (w.parseCache.version !== parseVersion || w.readTreeVersion !== readVersion) repeated.clear()
  if (result === end && losses === w.losses.entries.length && !w.blankFirst &&
    w.parseCache.version === parseVersion && w.readTreeVersion === readVersion) {
    const storedKey = key ?? repeatedGroupKey(w, document.children, from, end)
    if (storedKey === null) return result
    if (repeated.size >= 256) repeated.delete(repeated.keys().next().value!)
    repeated.set(storedKey, { lines: [...w.lines], chars: w.work.chars - chars, spent: w.work.spent - spent,
      rewritten: w.work.rewritten - rewritten, parses: w.parses - parses,
      work: run.stats.work.slice(workEntries) })
  }
  return result
}

// Read when a group is written: the import cycle of these modules can still be loading here.
const groupSteps = (): GroupSteps => ({
  groupEnd, groupEqual, readCore: coreReadback, readsBack, readsBackInItem, refused, repairBudget, resetLines, restoreEarlyState,
  restoreGroup, saveEarlyState, saveGroup, writeBlocks, writeShieldedGroup,
})

function writeDocumentGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  lastSourceStart: number, repeated: Map<string, RepeatedGroup>): number {
  const nodes = document.children
  const start = nodes[from]?.pos?.startOffset
  if (run.path !== 'plan' || nodes.length < 3 || from === 0 || nodes[from]?.type !== 'paragraph' ||
    start === undefined || start <= lastSourceStart) {
    repeated.clear()
    return writeGroupWithReports(w, run, document, from, first)
  }
  return writeRepeatedGroup(w, run, document, from, repeated)
}

function writeDocument(w: Writer, run: WriterRun, document: DocumentNode): string {
  const nodes = document.children
  const out: string[] = []
  const repeated = new Map<string, RepeatedGroup>()
  let lastSourceStart = -1
  let before: Node | null = null
  let list: Node | null = null
  for (let at = 0; at < nodes.length;) {
    const from = at
    const sourceStart = nodes[from]?.pos?.startOffset
    at = writeDocumentGroup(w, run, document, from, out.length === 0, lastSourceStart, repeated)
    if (sourceStart !== undefined) lastSourceStart = sourceStart
    if (w.lines.length === 0) continue
    if (out.length === 0 && w.blankFirst) out.push('')
    const blanks = before === null ? 0 : blankLinesBetween(w, before, list, nodes[from]!, false)
    addLines(out, w.lines, blanks)
    w.work.written += w.lines.reduce((total, line) => total + line.length + 1, blanks)
    before = nodes[at - 1]!
    list = lastBlock(nodes, from, at, list)
  }
  // C2-W-022: the output ends with one line ending, also behind a block that writes nothing.
  while (out.length > 1 && out[out.length - 1] === '') out.pop()
  return out.length === 0 ? '\n' : `${out.join('\n')}\n`
}

/** C2-B-215: the keyword starts the comment, and the comment ends or a space or a comma follows it. */
const CONTROL_VALUE = /^carve-lint-disable-next-line(?![^ ,])/
/** The parse work of the C2-W-144 check, as a multiple of the document length, so that it stays linear. */
const CONTROL_CHECK_BUDGET = 16

/** The runs of blank lines, as line ranges, that stand directly below a next-line control comment. */
function blanksBelowControls(lines: readonly string[]): [number, number][] {
  const spans: [number, number][] = []
  for (let at = 0; at + 1 < lines.length; at++) {
    if (!NEXT_LINE_CONTROL.test(lines[at]!) || !BLANK_IN_CONTAINERS.test(lines[at + 1]!)) continue
    let end = at + 1
    while (end < lines.length && BLANK_IN_CONTAINERS.test(lines[end]!)) end++
    if (end < lines.length - 1) spans.push([at + 1, end])
    at = end - 1
  }
  return spans
}

/** The next-line control comments of a tree, in a fixed order of its nodes. */
function controlComments(node: unknown, found: CommentNode[] = []): CommentNode[] {
  if (Array.isArray(node)) {
    for (const item of node) controlComments(item, found)
  } else if (isRecord(node)) {
    if (node['type'] === 'comment' && node['form'] === 'line' && typeof node['value'] === 'string' &&
      CONTROL_VALUE.test(node['value'])) found.push(node as unknown as CommentNode)
    for (const key of Object.keys(node).sort()) if (key !== 'pos') controlComments(node[key], found)
  }
  return found
}

/** Whether the line below `comment` in `lines` holds content, so that the comment suppresses findings on it. */
function suppressesBelow(comment: CommentNode, lines: readonly string[] | null): boolean {
  const end = comment.pos?.endLine
  if (lines === null || end === undefined) return true
  const below = lines[end]
  return below !== undefined && !BLANK_IN_CONTAINERS.test(below)
}

/** Whether `candidate` reads back as `tree` and gives no control comment a line it did not suppress (`live`). */
function sameControls(w: ReadbackWriter, candidate: string, tree: readonly Node[], live: readonly boolean[]): boolean {
  const parsed = parseWritten(w, candidate).children
  if (parsed.length !== tree.length || !parsed.every((node, index) => treesEqual(node, tree[index]!))) return false
  const lines = candidate.split('\n')
  const controls = controlComments(parsed)
  return controls.length === live.length &&
    controls.every((comment, index) => live[index] === true || !suppressesBelow(comment, lines))
}

/** C2-W-144: leaves out the blank lines below each control comment of `live` that suppressed a line of the source. */
function dropBlanksBelow(w: ReadbackWriter, source: string, tree: readonly Node[], live: readonly boolean[]): string {
  const lines = source.split('\n')
  const below = new Set(controlComments(tree).flatMap((comment, index) =>
    live[index] === true && comment.pos !== undefined ? [comment.pos.endLine] : []))
  const spans = blanksBelowControls(lines).filter(([from]) => below.has(from))
  if (spans.length === 0) return source
  let budget = CONTROL_CHECK_BUDGET * source.length
  const holds = (candidate: string): boolean => {
    budget -= candidate.length
    return sameControls(w, candidate, tree, live)
  }
  const without = (kept: readonly [number, number][]): string => {
    const dropped = new Set<number>()
    for (const [from, to] of kept) for (let index = from; index < to; index++) dropped.add(index)
    return lines.filter((_, index) => !dropped.has(index)).join('\n')
  }
  const all = without(spans)
  if (holds(all)) return all
  const taken: [number, number][] = []
  for (const span of spans) {
    if (budget <= 0) break
    if (holds(without([...taken, span]))) taken.push(span)
  }
  return without(taken)
}

/** C2-W-144: a blank line below each control comment that suppressed nothing in the source and would now. */
function restoreBlanksBelow(w: ReadbackWriter,
  written: string, tree: readonly Node[], live: readonly boolean[]): string {
  if (live.every((entry) => entry)) return written
  const lines = written.split('\n')
  const at = new Set(controlComments(parseWritten(w, written).children).flatMap((comment, index) =>
    live[index] !== true && comment.pos !== undefined && suppressesBelow(comment, lines) ? [comment.pos.endLine] : []))
  if (at.size === 0) return written
  // The blank line keeps the quote marks of the comment line, so that it stays inside the quote.
  const candidate = lines.flatMap((line, index) => at.has(index) ? [QUOTE_CHAIN.exec(lines[index - 1]!)![0], line] : [line])
    .join('\n')
  return sameControls(w, candidate, tree, live) ? candidate : written
}

/**
 * C2-W-144: a control comment that suppressed a line of `original`, the source of the tree, is written directly above
 * the next line, and one that suppressed nothing keeps a blank line below it, where the tree reads back the same.
 */
function keepControlsAbove(w: ReadbackWriter & Pick<Writer, 'authoredLines'>,
  document: DocumentNode, source: string, original: string | null): string {
  if (!source.includes('carve-lint-disable-next-line')) return source
  const authored = w.authoredLines ?? original?.split('\n') ?? null
  const live = controlComments(document.children).map((comment) => suppressesBelow(comment, authored))
  const tree = parseWritten(w, source).children
  return restoreBlanksBelow(w, dropBlanksBelow(w, source, tree, live), tree, live)
}

/** C2-L-056: the source of a sidecar, or null where it holds the bytes of a base64 input. */
function layoutSource(layout: WriteOptions['layout']): string | null {
  return layout?.encoding === 'base64' ? null : layout?.source ?? null
}

/**
 * Reports the losses of the marks that `covering` holds, which are no nodes of the tree, at the cells whose counts give
 * them. The `span` of a mark is that count.
 */
function loseAtCounts(w: Writer, covering: ReadonlyMap<Node, Node>): void {
  const { entries, nodes, steps } = w.losses
  const cells = nodes.map((node) => node === null ? undefined : covering.get(node))
  if (cells.every((cell) => cell === undefined)) return
  w.losses.entries = entries.filter((_, at) => cells[at] === undefined)
  w.losses.nodes = nodes.filter((_, at) => cells[at] === undefined)
  for (const [at, entry] of entries.entries()) {
    const [cell, mark] = [cells[at], nodes[at]]
    if (cell === undefined || mark?.type !== 'table_cell') continue
    lose(w, cell, steps?.get(entry) === '/span' ? mark.span ?? null : null)
  }
}

/** C2-W-145: the document written with the marks of its span counts, its losses at the cells of the supplied tree. */
function writeWithSpanMarks(w: Writer, run: WriterRun, document: DocumentNode, original: string | null): string {
  // A document made of prose leaves cannot hold a table. Avoid a second walk through every inline
  // node just to establish that no span marks need adding.
  if (document.children.every((node) => node.type === 'paragraph' || node.type === 'heading')) {
    return keepControlsAbove(w, document, writeDocument(w, run, document), original)
  }
  const spans = addSpanMarks(document, w.spanCuts)
  let source: string
  try {
    source = keepControlsAbove(w, document, writeDocument(w, run, document), original)
  } finally {
    spans?.restore()
  }
  if (spans === null) return source
  loseAtCounts(w, spans.covering)
  loseSpanCuts(w, document, (node) => writtenChildren(w, node))
  for (const cell of spans.unspelled) lose(w, cell, 'rowspan')
  return source
}

/** C2-W-151: the document written without the spaces and tabs that would end a line of text, then restored. */
function writeTrimmed(w: Writer, run: WriterRun, document: DocumentNode, original: string | null, apart: readonly string[],
  tables: TableRepair | null): string {
  resetRewriteCache()
  const lost: LineEndLosses = []
  const broken = new Set<Node>()
  const parts = new Set<Node>()
  const restore = trimLineEnds(document, (table) => tableFormat(w, table) !== 'pipe', w.wrapPoints, lost, broken,
    joinOf(document, apart, run))
  let restoreValues: (() => void)[] = []
  let source: string
  try {
    restoreValues = spaceSnippetBreaks(document, lost, parts)
    source = writeFlattened(w, document, { lost, made: parts }, () => {
      const unsplit = broken.size === 0 ? null : splitLineBlocks(document, lost, parts)
      try {
        const written = writeWithSpanMarks(w, run, document, original)
        return tables === null ? written : tables.repair(document, written)
      } finally {
        unsplit?.()
      }
    })
  } finally {
    for (const restoreValue of restoreValues) restoreValue()
    restore?.()
  }
  losePartsAsOne(w, parts)
  loseLineEnds(w, document, lost)
  tables?.finish(document, source)
  return source
}

/** C2-W-012: the document written with the text of the blocks in captions and cells in their place, then restored. */
function writeFlattened(w: Writer, document: DocumentNode, marks: SplitMarks, write: () => string): string {
  const restore = flattenSlots(w, document, marks)
  try {
    return write()
  } finally {
    restore?.()
  }
}

/** What `document` defines, or the keys and terms given in its place. */
function documentScope(document: DocumentNode, linkKeys?: ReadonlySet<string>, abbreviations?: ReadonlyMap<string, string>): SourceScope {
  return {
    linkKeys: linkKeys ??
      new Set(document.children.filter((node) => node.type === 'link_reference_definition').map((node) => node.key)),
    abbreviations: abbreviations ?? readAbbreviations(document),
  }
}

export function prepareDocumentWriter(w: Writer, document: DocumentNode, layout: WriteOptions['layout'],
  linkKeys?: ReadonlySet<string>, abbreviations?: ReadonlyMap<string, string>): void {
  const scope = documentScope(document, linkKeys, abbreviations)
  w.linkKeys = scope.linkKeys
  w.abbreviations = scope.abbreviations
  w.lineFeedValues = holdsLineFeedValue(document)
  if (layout !== undefined && w.facts !== null) {
    readLayout(w, w.facts, document, layout.nodes)
    w.sourceTableRows = new SourceTableRows(layout.nodes)
  }
  const lead = document.children[0]
  w.leadingFrontmatter = lead?.type === 'frontmatter' && lead.attrs === undefined && lead.lang === undefined ? lead : null
  w.topBlocks = topPredecessors(w, document.children)
  w.caretPairs = new CaretPairMemo(document.children,
    (node) => node.type === 'line_block' || (node.type === 'div' && usesHardBreakOpener(w, node)))
  w.openerRuns = null
}

/** Attach the source once for all claimed nodes in one document. */
function attachAuthoredSource(w: Pick<Writer, 'authored' | 'authoredLines'>,
  source: string | null, shared?: AuthoredSource): void {
  if (source === null) return
  w.authored = shared?.bytes ?? new TextEncoder().encode(source)
  w.authoredLines = shared?.lines ?? null
}

// C2-W-006: a fallback can end or open the place of the source behind it, so each write settles one source of a leaf. A
// tree may be written this often, or until its writes hold this many characters, so the cost stays linear in long text.
// The writes after that settle the sources of one form in each leaf at once, and in the end every source left.
const SOURCE_ROUNDS = 8
const SOURCE_CHARACTERS = 1 << 15

/** `read` is the parse of the source, where a step has it. */
type Written = { output: WriteOutput, stats: WriterStats, read?: DocumentNode }
type WriteArguments = [document: DocumentNode, options: WriteOptions | undefined, path?: WriterPath, check?: boolean, linkKeys?:
  ReadonlySet<string>, original?: string | null, verifiedSourceBytes?: Uint8Array, budget?: LossBudget,
  abbreviations?: ReadonlyMap<string, string>, authoredSource?: AuthoredSource, repairCode?: boolean, repairTables?: boolean]

/** Writes a tree that is known to be valid. A field of a text that source has no place for never reaches the writer. */
export function writeTreeWithStats(...[document, options, ...rest]: WriteArguments): Written {
  const written = withEmptyHeadings(document, options, (tree, settings) => writeWithHeadings(tree, settings, ...rest))
  // The fields of the root stand in front of its blocks (C2-W-158).
  written.output.diagnostics.unshift(...declarationLosses(document, options?.extensions))
  return written
}

function writeWithHeadings(...args: WriteArguments): Written {
  const [document, options, path, check = options?.check !== false, ...rest] = args
  const repairTables = args[11] !== false
  const write = (tree: DocumentNode, settings: WriteOptions | undefined) =>
    withoutStrayCode(tree, repairTables, (copy) => writeEscaped(copy, settings, path, check, ...rest))
  const first = write(document, options)
  const written = check && first.output.source.includes(CODE_MARK) ? withoutLiveText(document, first, sourceSpelling, true) : first
  return check && repairTables && written.output.diagnostics.length > 0 ? withLossReports(document, options, written, write) : written
}

function writeEscaped(...args: WriteArguments): Written {
  return withoutLiveText(args[0], writeAsPlaced(...args), sourceSpelling)
}

/** The write alone: where a loss moves text, the text can read back as a construct (write-live-text.ts). */
function writeAsPlaced(...[document, options, ...rest]: WriteArguments): Written {
  // C2-W-057 fills the empty bodies of a supplied tree. The parse of a source comes with that source.
  const crs = typeof rest[3] !== 'string'
  const unwritten = unwrittenFields(document, document.extensions, crs)
  // The comments go first: a mark that is empty without them gives way.
  const write = (tree: DocumentNode, settings: WriteOptions | undefined) =>
    writeInRounds(tree === document ? unwritten : unwrittenFields(tree, tree.extensions, crs), [tree, settings, ...rest])
  const writeLines = (tree: DocumentNode, settings: WriteOptions | undefined) =>
    unwritten.lineBlockComments ? withoutLineComments(tree, settings, write) : write(tree, settings)
  const writeBodies = (tree: DocumentNode, settings: WriteOptions | undefined) =>
    unwritten.blankBodies ? withFilledBodies(tree, settings, crs, writeLines) : writeLines(tree, settings)
  return withoutLostTitles(document, options, writeBodies)
}

/** The write of a changed copy whose losses are compared with those of the tree. */
export function writeProbe(document: DocumentNode, options: WriteOptions | undefined): WriteOutput {
  return writeAsPlaced(writableTree(document), options).output
}

function writeInRounds(unwritten: Unwritten, [document, options, ...rest]: WriteArguments): Written {
  if (!unwritten.ids && !unwritten.fields && !unwritten.places) return writeSpellableTree(document, options, ...rest)
  const failed = new Set<string>()
  for (let round = 1; ; round++) {
    if (unwritten.places) refusePlaces(document, failed)
    const { output, stats, kept } = writeRound(unwritten, failed, [document, options, ...rest])
    // C2-X-049: an extension that does not read back is written as its fallback, which is core source.
    const refused = lostPlaces(output.diagnostics).filter((path) => kept.includes(path) && !isInlineSourceAt(document, path))
    if (unwritten.places) {
      const scope = documentScope(document, rest[2], rest[6])
      pushAll(refused, unreadOrEscaped(document, { output, stats }, (written) => unreadAfter(round, document, written, failed, scope)))
      output.diagnostics = withoutShiftedSources(document, output, failed, aloneIn(scope))
    }
    if (refused.length === 0) {
      if (unwritten.fields) output.diagnostics = withUnhostedLosses(document, output.diagnostics, kept)
      return { output, stats: { ...stats, leftOut: failed } }
    }
    for (const path of refused) failed.add(path)
  }
}

function aloneIn(scope: SourceScope): SourceForms {
  return { read: (node) => coreReadback(node, scope), write: writeInlineAlone }
}

/**
 * What `unread` gives for the written source, or for the one with more escapes: beside a loss a text can stand without
 * one and read as attributes of the source in front of it. The output takes that source where it gives back them all.
 */
function unreadOrEscaped(document: DocumentNode, written: Written, unread: (output: WriteOutput) => string[]): string[] {
  const { output } = written
  const refused = unread(output)
  if (refused.length === 0) return refused
  const escaped = withoutLiveText(document, written, sourceSpelling).output
  if (escaped.source === output.source || unread(escaped).length > 0) return refused
  output.source = escaped.source
  return []
}

/** The places of the sources that the write number `round` does not give back. */
function unreadAfter(round: number, document: DocumentNode, output: WriteOutput, failed: ReadonlySet<string>,
  scope: SourceScope): string[] {
  const last = Math.max(SOURCE_ROUNDS, SOURCE_CHARACTERS / output.source.length)
  if (round >= last + 2 * SOURCE_ROUNDS) return []
  const late = round < last + SOURCE_ROUNDS ? 'form' : 'all'
  return unreadSources(document, output, failed, aloneIn(scope), round < last ? 'first' : late)
}

function writeInlineAlone(node: InlineExtensionNode): string {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [node] }] }
  return writeSpellableTree(writableTree(document), undefined).output.source.trimEnd()
}

/** Writes the tree once, with the fallbacks of the extensions at the paths `failed`. */
function writeRound(unwritten: Unwritten, failed: ReadonlySet<string>, [document, options, ...rest]: WriteArguments):
  Written & { kept: readonly string[] } {
  // C2-A-228: host node ids are not written and are no loss.
  const registered = new Set(options?.extensions?.map(({ name }) => name))
  const { document: spellable, kept } = unwritten.ids || unwritten.fields
    ? withoutUnwritten(document, unwritten, registered, failed) : { document, kept: [] }
  if (!unwritten.places || failed.size === 0) return { ...writeSpellableTree(spellable, options, ...rest), kept }
  const placed = new PlacedFallbacks(document, failed, spellable === document ? null : spellable)
  const write = (tree: DocumentNode, settings: WriteOptions | undefined) => writeSpellableTree(tree, settings, ...rest)
  const moved = placed.options(options)
  // A fallback in a line of a line block may hold comments too.
  const { output, stats } = unwritten.lineBlockComments ? withoutLineComments(placed.document, moved, write) : write(placed.document, moved)
  return { output: { ...output, diagnostics: placed.losses(output.diagnostics) }, stats, kept }
}

function lostPlaces(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : [])
}

/** `first`, or what `write` gives with fewer losses. Most rows have a shorter form than that one, so it comes last. */
function withFreedKeys(document: DocumentNode, first: Written, repairTables: boolean, write: () => Written):
  { joined: Written, freesKeys: boolean } {
  const losses = first.output.diagnostics.length
  if (losses === 0 || !repairTables || !holdsRunsBehindKeys(document)) return { joined: first, freesKeys: false }
  const freed = write()
  const freesKeys = freed.output.diagnostics.length < losses
  const [other, joined] = freesKeys ? [first, freed] : [freed, first]
  // The texts and the lint of the attempt that is not taken say nothing about the source.
  const { joinedTexts = [], unsettledLint = false } = joined.stats
  return { joined: { ...joined, stats: { ...combineStats([other.stats, joined.stats]), joinedTexts, unsettledLint } }, freesKeys }
}

/**
 * C2-A-161, C2-W-091: adjacent texts are written as the one text they equal. Its loss stands at the first of them, so
 * where those texts on their own give the same source, the losses of that write name the text that changed (C2-W-124).
 */
function writeSpellableTree(...[document, options, path = 'plan', check = options?.check !== false, linkKeys,
  original = layoutSource(options?.layout), bytes, budget, abbreviations, authored, repairCode = true,
  repairTables = true]: WriteArguments): Written {
  const write = (apart: readonly string[], frees: boolean) => writeOnce(document, options, path, check, linkKeys, original,
    bytes, budget, abbreviations, authored, repairCode, repairTables, apart, frees)
  const { joined, freesKeys } = withFreedKeys(document, write([], false), repairTables, () => write([], true))
  if (!joined.stats.joinedTexts?.length) return joined
  const apart = write(joined.stats.joinedTexts, freesKeys)
  return apart.output.source === joined.output.source ? { ...apart, stats: combineStats([joined.stats, apart.stats]) } : joined
}

function writeOnce(document: DocumentNode, options: WriteOptions | undefined, path: WriterPath, check: boolean,
  linkKeys: ReadonlySet<string> | undefined, original: string | null, verifiedSourceBytes: Uint8Array | undefined,
  budget: LossBudget | undefined, abbreviations: ReadonlyMap<string, string> | undefined,
  authoredSource: AuthoredSource | undefined, repairCode: boolean, repairTables: boolean, apart: readonly string[],
  freesKeys = false): Written {
  const inputDocument = document
  const stats: WriterStats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
  const run: WriterRun & { compared: Set<Node> } = { path, check, stats, compared: new Set() }
  const layout = options?.layout
  const facts = layout === undefined ? null : new Map<Node, WriterFacts>()
  const w = createWriter(facts, options?.alignTables === true, spellClaimedNode, options?.extensions)
  w.verifiedSourceBytes = verifiedSourceBytes
  w.freesKeys = freesKeys
  // C2-W-127: under `normalize` the fallback of C2-W-088 still reads the source the tree was parsed from.
  const authored = layout === undefined ? original : layoutSource(layout)
  attachAuthoredSource(w, authored, authoredSource)
  document = withSourceAlts(w, document)
  prepareDocumentWriter(w, document, layout, linkKeys, abbreviations)
  w.work.source = original?.length ?? 0
  // The padding and the recorded wraps of a cell fit the row that this write gives.
  const keepsRows = w.alignTables || layout?.nodes.some(({ wraps }) => wraps !== undefined && wraps.length > 0) === true
  // The `repair` path is taken only where it loses nothing.
  const tables = check && repairTables && path === 'plan' ? new TableRepair(w, inputDocument.extensions, {
    alone: (tree, pipes) => (keepsRows ? writeEscaped : writeTreeWithStats)(writableTree(tree), {
      extensions: w.extensions, alignTables: w.alignTables, layout: pipes,
    }, 'plan', true, w.linkKeys, null, undefined, undefined, w.abbreviations, undefined, true, false).output.source,
    escapeLive: (tree, written, losses) => escapeLiveText(tree, written, losses, sourceSpelling),
  }) : null
  const source = (w.spanCuts = new SpanCuts()).restoreAfter(() => {
    const written = writeTrimmed(w, run, document, original, apart, tables)
    referenceHrefLosses(w, document, written, linkKeys)
    if (check) loseChangedTexts(w, document, written, run.compared, run.inCaptions)
    return written
  })
  const diagnostics = writerDiagnostics(document, w, stats, source, budget, check)
  stats.joinedTexts = placesNamed(document, diagnostics, run.joined)
  stats.parses = w.parses
  stats.unsettledLint = w.work.unsettledLint === true
  const first = { output: { source, diagnostics }, stats }
  const retryCode = (tree: DocumentNode) => writeOnce(tree, options, path, check, linkKeys, original,
    verifiedSourceBytes, budget, abbreviations, authoredSource, false, repairTables, apart)
  const result = repairCodeLineFeeds(document, first, repairCode, check, retryCode)
  if (losesOnEachPath(w, run, document, result)) return result
  return recoverStructuralLoss(result, {
    document: inputDocument, options, path, check, linkKeys, original, verifiedSourceBytes, budget, abbreviations,
    authoredSource, repairCode, repairTables, apart,
  })
}

/** Whether the other path surely loses something too. Joined texts and dropped line-feed losses are counted over both paths. */
function losesOnEachPath(w: Writer, { joined }: WriterRun, document: DocumentNode, { output }: Written): boolean {
  return joined === undefined && !w.lineFeedValues && losesCellBlocks(document, output.diagnostics)
}

interface RecoveryRequest {
  document: DocumentNode
  options: WriteOptions | undefined
  path: WriterPath
  check: boolean
  linkKeys: ReadonlySet<string> | undefined
  original: string | null
  verifiedSourceBytes: Uint8Array | undefined
  budget: LossBudget | undefined
  abbreviations: ReadonlyMap<string, string> | undefined
  authoredSource: AuthoredSource | undefined
  repairCode: boolean
  repairTables: boolean
  apart: readonly string[]
}

/**
 * C2-W-088: try the existing repair path when Stage B leaves only a structural loss. A field that `reportMovedText`
 * added follows from that loss. A shape that no source gives is lost on that path too.
 */
function recoverStructuralLoss(result: Written, request: RecoveryRequest): Written {
  if (request.path !== 'plan' || !request.check || !result.output.diagnostics.some((entry) =>
    entry.code === 'structure-unspellable') || result.output.diagnostics.filter((entry) =>
    entry.code !== 'structure-unspellable' && writerHasLoss([entry])).length > (result.stats.movedLosses ?? 0) ||
    holdsUnreadable(request.document.children)) return result
  const { document, options, check, linkKeys, original, verifiedSourceBytes, budget, abbreviations, authoredSource, repairCode,
    repairTables, apart } = request
  const repaired = writeOnce(document, options, 'repair', check, linkKeys, original,
    verifiedSourceBytes, budget, abbreviations, authoredSource, repairCode, repairTables, apart)
  const stats = combineStats([result.stats, repaired.stats])
  return writerHasLoss(repaired.output.diagnostics) ? { ...result, stats } : { ...repaired, stats }
}

export function writeTree(document: DocumentNode, options: WriteOptions | undefined, check?: boolean,
  original?: string, verifiedSourceBytes?: Uint8Array): WriteOutput {
  return writeTreeWithStats(document, options, 'plan', check ?? options?.check !== false, undefined, original,
    verifiedSourceBytes).output
}

/** Verify a repaired spelling against the complete tree before replacing a reported loss. */
function repairReadsBack(document: DocumentNode, output: WriteOutput): boolean {
  try {
    const children = buildSource(output.source, false).document.children
    return children.length === document.children.length &&
      children.every((node, at) => {
        const original = document.children[at]
        return original !== undefined && treesEqual(node, original)
      })
  } catch {
    return false
  }
}

/** The canonical Carve source of a tree, with what could not be written (C2-W-011). The tree is validated first. */
export function writeWithDiagnostics(document: DocumentNode, options?: WriteOptions): WriteOutput {
  validateTree(document, undefined, undefined, options?.extensions)
  // Trimming temporarily edits nodes; snapshots and other frozen trees need their own writable copy.
  return writeTree(writableTree(document), options)
}

/**
 * `writeWithDiagnostics` of the public calls: a supplied sidecar is read first as a reader reads it, judged against the
 * tree, and refused with `CarveLayoutError` (C2-W-001, C2-L-058). The engine's own callers pass partial facts instead.
 */
export function writeReadingLayout(document: DocumentNode, options?: WriteOptions): WriteOutput {
  validateTree(document, undefined, undefined, options?.extensions)
  if (options?.layout !== undefined) validateLayout(options.layout, document)
  return writeTree(writableTree(document), options)
}

/** An importer can retry false nested-bracket losses without changing the public writer's spelling. */
export function writeForImport(document: DocumentNode): WriteOutput {
  const first = writeWithDiagnostics(document)
  if (!first.diagnostics.some(entry => entry.code === 'structure-unspellable') || !hasNestedBracketText(document)) {
    return first
  }
  const repaired = writeTreeWithStats(writableTree(document), undefined, 'repair').output
  return repaired.diagnostics.some(entry => entry.code === 'structure-unspellable') || !repairReadsBack(document, repaired)
    ? first : repaired
}

/**
 * `writeWithDiagnostics` for an import that keeps `budget` of the losses, with the number of line-feed losses it left
 * out: those the import would leave out or count past its limit (C2-H-204, C2-H-205).
 */
export function writeWithLossBudget(document: DocumentNode, budget: LossBudget):
  { output: WriteOutput, dropped: number } {
  validateTree(document)
  document = writableTree(document)
  const { output, stats } = writeTreeWithStats(document, undefined, 'plan', true, undefined, undefined, undefined, budget)
  if (output.diagnostics.some(entry => entry.code === 'structure-unspellable') && hasNestedBracketText(document)) {
    const repaired = writeTreeWithStats(document, undefined, 'repair', true, undefined, undefined, undefined, budget)
    if (!repaired.output.diagnostics.some(entry => entry.code === 'structure-unspellable') &&
      repairReadsBack(document, repaired.output)) {
      return { output: repaired.output, dropped: repaired.stats.droppedLosses ?? 0 }
    }
  }
  return { output, dropped: stats.droppedLosses ?? 0 }
}

/**
 * `write` of a tree as if the link reference definitions with the keys `linkKeys` followed it, without writing them:
 * the tree is written with those keys, and the terms of `abbreviations`, defined.
 */
export function writeWithLinkKeys(document: DocumentNode, linkKeys: ReadonlySet<string>,
  abbreviations?: ReadonlyMap<string, string>): string {
  validateTree(document)
  const result = writeTreeWithStats(writableTree(document), undefined, 'plan', true, linkKeys, undefined, undefined, undefined,
    abbreviations).output
  if (writerHasLoss(result.diagnostics)) throw new CarveWriteError(result.diagnostics)
  return result.source
}

/** The canonical Carve source of a tree (C2-W-001). */
export function write(document: DocumentNode, options?: WriteOptions): string {
  const result = writeWithDiagnostics(document, options)
  if (writerHasLoss(result.diagnostics)) throw new CarveWriteError(result.diagnostics)
  return result.source
}
