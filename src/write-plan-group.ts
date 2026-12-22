// Plan groups, pairing, references, and ordered repair attempts.
import {
  ATTRIBUTE_QUOTE_TEXT, BRACKET_OPEN, CLOSE_BRACE, DOUBLE_DASH_RUN, DOUBLE_QUOTE, EDITORIAL_MARK, EDITORIAL_OPEN, EMPTY_LABEL_END,
  ESCAPED_DASH, ESCAPE_MARK, MARK, OPEN_BRACE, QUOTE_CODE, isBareMark,
} from './write-tables.ts'
import { captionOf, childNodes, type DocumentNode, forEachSlot, type Node, type ParagraphNode, type TextNode } from './ast.ts'
import { normalizeAuthoredContent } from './write-authored-content.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { exhausted } from './write-check.ts'
import { caretLineEscapes } from './write-carets.ts'
import { hasTextMark } from './write-lint.ts'
import { groupEnd } from './write-group-shape.ts'
import { leavesKindBare } from './write-kinds.ts'
import { addAsked } from './write-layout-sidecar.ts'
import { type Asked, pairEscapes } from './write-pairs.ts'
import {
  addPlanned,
  noteReason,
  planReason,
  planWrite,
  readsBack,
  restoreEscapes,
  settledPlan,
} from './write-plan-readback.ts'
import type { Plan } from './write-plan.ts'
import { dropPrunedEscapes } from './write-prune-rounds.ts'
import { bracedNameEscapes, inHyphenRun } from './write-prune-scan.ts'
import { deferredKindRescue, dropKindRescue, repairGroupStageB } from './write-repair-stageb.ts'
import { groupNodes, resetLines } from './write-repair-state.ts'
import {
  lose, type LossMark, markLosses, recordedRaw, type ReadbackWriter, type RepairChoices, type RepairWriter,
  rollBackLosses, type Writer,
} from './write-state.ts'

type GroupChoices = RepairChoices & Pick<Writer, 'prunedFrom' | 'bracedAnyway' | 'reportedBraceKinds' | 'reportedStarEscapes'>
type EarlyWriter = GroupChoices & RepairWriter & Pick<Writer, 'blankFirst' | 'parsed' | 'lines' | 'probes'>
import {
  beyondSourceDepth,
  MAX_PAIR_ROUNDS,
  repairGroup,
  restoreGroup,
  saveGroup,
  finishWriterLint,
  writeOrdinaryGroup,
  writeSimpleSpanForest,
} from './write-repair-group.ts'
import type { WriterRun } from './write.ts'
export interface GroupPairs {
  late: boolean
  settled: boolean
  /** For EARLY_FINAL, the escapes right after the early ones: while they stand, the test after the write finds nothing. */
  final: Map<TextNode, number[]> | null
}

function sameEscapes(escapes: ReadonlyMap<TextNode, readonly number[]>, final: ReadonlyMap<TextNode, readonly number[]>): boolean {
  if (escapes.size !== final.size) return false
  for (const [node, offsets] of escapes) {
    const kept = final.get(node)
    if (kept === undefined || kept.length !== offsets.length) return false
    for (let at = 0; at < offsets.length; at++) if (kept[at] !== offsets[at]) return false
  }
  return true
}

export function planGroup(w: Writer, run: WriterRun, group: readonly Node[], first: boolean, pairs: GroupPairs): boolean {
  const reported = w.losses.entries.length
  w.linkFallback = true
  const plan = settledPlan(w, run, group, first, reported)
  if (plan === null) return false
  const replaced = addPlanned(w, plan)
  if (leavesKind(w, run, group, plan, replaced)) return false
  if (!writePlanned(w, run, group, plan, replaced)) return false
  // C2-W-016: a CR at a line end has no spelling; the group is reported and does not read back.
  for (const node of plan.lost) lose(w, node, 'value')
  const checked = run.check && plan.lost.length === 0 && w.lines.length > 0
  // The pair test reads its own spelling back, also where the run checks nothing, as the repair it replaces does.
  const placed = pairs.late && plan.lost.length === 0 && w.lines.length > 0 && run.path === 'plan'
    ? testLatePairs(w, group, first, pairs) : REFUSED
  if (placed === PLACED) {
    // C2-W-089: the plan alone did not decide a group that needed a pair round and its parse.
    run.stats.repaired++
    pairs.settled = true
    return true
  }
  if (checked && !readsBack(w, group, first)) {
    restoreEscapes(w, replaced)
    noteReason(run, 'check', '')
    return false
  }
  // The pair rules asked nothing of the planned spelling, so the test after the write would find nothing either.
  if (placed === NONE_ASKED) pairs.settled = true
  return true
}

/** Writes the group with the planned escapes; false, with the escapes taken back, where the repair decides a tag brace. */
function writePlanned(w: Writer, run: WriterRun, group: readonly Node[], plan: Plan,
  replaced: readonly [TextNode, number[] | undefined][]): boolean {
  if (replaced.length > 0) {
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
  }
  if (!keepsNameBrace(w, plan)) return true
  restoreEscapes(w, replaced)
  noteReason(run, 'sigil end', '')
  return false
}

/** C2-W-088: a round escapes every opener of a kind its parse reports; a plan that leaves one bare goes to the rounds. */
function leavesKind(w: Writer, run: WriterRun, group: readonly Node[], plan: Plan,
  replaced: readonly [TextNode, number[] | undefined][]): boolean {
  if (!w.kindRounds || w.planKinds || plan.escapes.size === 0 || !leavesKindBare(w, group, plan.escapes, w.escapes)) return false
  restoreEscapes(w, replaced)
  noteReason(run, 'kind', '')
  w.planWhy = 'kind'
  return true
}

const REFUSED = 0
const PLACED = 1
const NONE_ASKED = 2

/** `placeLatePairs`, where the early escapes still stand as they were proven final, asks nothing. */
function testLatePairs(w: Writer, group: readonly Node[], first: boolean, pairs: GroupPairs): number {
  return pairs.final !== null && sameEscapes(w.escapes, pairs.final) ? NONE_ASKED : placeLatePairs(w, group, first)
}

/**
 * C2-W-146: the pair escapes of a planned group are placed before its readback, so the one readback of the plan
 * checks the final spelling. Returns REFUSED, with `w` as before, where the repair would treat the group otherwise:
 * a round that reports a loss, a spelling that does not read back, or escapes the repair could prune.
 */
function placeLatePairs(w: Writer, group: readonly Node[], first: boolean): number {
  let asked = pairEscapes(group, w.escapes)
  if (asked.size === 0) return NONE_ASKED
  const escapes = new Map(w.escapes)
  const mark = markLosses(w)
  for (let round = 0; round < MAX_PAIR_ROUNDS && asked.size > 0; round++) {
    addAsked(w, asked)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (w.losses.entries.length > mark.entries) break
    asked = pairEscapes(group, w.escapes)
  }
  if (asked.size === 0 && w.losses.entries.length === mark.entries && !mayPrune(w.lines, group) &&
    !beyondSourceDepth(group) && readsBack(w, group, first)) return PLACED
  w.escapes = escapes
  rollBackLosses(w, mark)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return REFUSED
}

/**
 * C2-W-125 six, C2-W-091: the repair keeps a backslash its rounds placed beside another construct. A bare brace before a
 * tag whose stretch holds the plan's `\-` behind the name stays bare only as `prunableOpener` takes its backslash: no
 * other text backslash in the group. Names beside a mark of the tree need the same. Otherwise the repair decides.
 */
function keepsNameBrace(w: Pick<Writer, 'lines'>, plan: Plan): boolean {
  if (plan.nameEscapes === 0) return false
  let escapes = 0
  for (const list of plan.escapes.values()) escapes += list.length
  if (plan.namesBesideMarks && escapes !== plan.nameEscapes) return true
  for (const line of w.lines) {
    for (let at = line.indexOf(EDITORIAL_OPEN); at >= 0; at = line.indexOf(EDITORIAL_OPEN, at + 2)) {
      const close = line.indexOf(CLOSE_BRACE, at + 2)
      const dash = line.indexOf(ESCAPED_DASH, at + 2)
      if (line[at - 1] === ESCAPE_MARK || close < 0 || dash < 0 || dash > close) continue
      if (inHyphenRun(line, dash) || escapes !== bracedNameEscapes(line, at - 1, close)) return true
    }
  }
  return false
}

/** Whether the written group holds a backslash that `prunableOpener` can take, which only the repair prunes. */
function mayPrune(lines: readonly string[], group: readonly Node[]): boolean {
  let breaks: boolean | null = null
  for (const line of lines) {
    for (let at = line.indexOf(ESCAPE_MARK); at >= 0; at = line.indexOf(ESCAPE_MARK, at + 1)) {
      const next = line[at + 1]
      if (next === OPEN_BRACE && (isBareMark(line[at + 2]) || line[at + 2] === EDITORIAL_MARK)) return true
      if (next === BRACKET_OPEN && (line.startsWith(EMPTY_LABEL_END, at + 2) || line.startsWith(DOUBLE_DASH_RUN, at + 2))) return true
      if (next === MARK.strong && (breaks ??= breakInPair(group))) return true
    }
  }
  return false
}

/** Whether emphasis or strong below `nodes` holds a soft break, behind which `starAfterBreak` can find a star. */
function breakInPair(nodes: readonly Node[]): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'emphasis' || node.type === 'strong') && node.children.some((child) => child.type === 'soft_break')) return true
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
  return false
}

/** C2-W-089: the group as the repair writes it, compared with the plan in `both`. */
/** The `both` path: the repair runs from the escapes as they stood before the plan, and the two forms are compared. */
export function compareWithRepair(
  w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean, before: ReadonlyMap<TextNode, number[]>,
): number {
  const planned = w.lines
  w.escapes = new Map(before)
  const end = repairGroup(w, document, from, first, w.losses.entries.length)
  if (w.lines.join('\n') !== planned.join('\n')) {
    run.stats.differences.push(`${JSON.stringify(planned.join('\n'))} repair ${JSON.stringify(w.lines.join('\n'))}`)
  }
  return end
}

/**
 * Writes the group of top-level blocks that starts at `from` into `w.lines` and returns its end:
 * by its plan where the plan decides it, and by the repair otherwise.
 */
export function clearGroupChoices(w: GroupChoices): void {
  if (w.escapes.size > 0) w.escapes = new Map()
  w.caseEightLinks.clear()
  w.prunedFrom.clear()
  w.reportedBraceKinds.clear()
  w.reportedStarEscapes.clear()
  if (w.bracedAnyway.size > 0) w.bracedAnyway = new Set()
  if (w.forms.size > 0) w.forms.clear()
  if (w.attempts.size > 0) w.attempts.clear()
}

interface EarlyState {
  losses: LossMark
  blankFirst: boolean
  parsed: DocumentNode | null
}

export function saveEarlyState(w: RepairWriter & Pick<Writer, 'blankFirst' | 'parsed'>): EarlyState {
  return { losses: markLosses(w), blankFirst: w.blankFirst, parsed: w.parsed }
}

export function restoreEarlyState(w: EarlyWriter, state: EarlyState): void {
  clearGroupChoices(w)
  w.lines = []
  w.blankFirst = state.blankFirst
  w.parsed = state.parsed
  rollBackLosses(w, state.losses)
  w.probes.clear()
}

/** C2-W-146: new pair escapes go through the repair's readback test until no pair is left. */
export function repairPairEscapes(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  initialEnd: number): number {
  let end = initialEnd
  for (let round = 0; round < MAX_PAIR_ROUNDS; round++) {
    const asked = pairEscapes(document.children.slice(from, end), w.escapes)
    if (asked.size === 0) break
    if (round === 0) run.stats.repaired++
    const before = saveGroup(w, end)
    addAsked(w, asked)
    end = repairGroup(w, document, from, first, w.losses.entries.length)
    if (w.losses.entries.length > before.losses.entries) {
      end = restoreGroup(w, before)
      break
    }
  }
  return end
}

/** The early pair escapes of the group being started; `addAsked` hands their lists to the writer before the write. */
export const EARLY: Asked = new Map()

export function writeGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  // A blank line separates groups, so earlier escape and form choices no longer affect readback.
  if (from > 0) clearGroupChoices(w)
  const group = document.children.slice(from, groupEnd(w, document.children, from))
  const mark = markLosses(w)
  const references = verbatimReferences(w, group)
  let end: number
  if (references.length === 0) end = writeGroupEscapes(w, run, document, from, first, group)
  else {
    w.verbatimRefs = false
    const planned = run.stats.planned
    try {
      end = writeGroupEscapes(w, run, document, from, first, group)
    } finally {
      w.verbatimRefs = true
    }
    takeVerbatimReferences(w, run, document.children.slice(from, end), first && !w.blankFirst, references,
      run.stats.planned > planned)
  }
  if (w.losses.entries.length > mark.entries && (w.facts !== null || w.authored !== null)) {
    const settled = document.children.slice(from, end)
    settleLosses(w, settled, first && !w.blankFirst, mark, references.length > 0)
    if (w.losses.entries.length > mark.entries && deferredKindRescue(w, settled, first)) rollBackLosses(w, mark)
  }
  dropKindRescue(w)
  if (w.losses.entries.length > mark.entries) {
    const settled = document.children.slice(from, end)
    restoreAttributeQuote(w, settled, first && !w.blankFirst, mark)
    if (w.losses.entries.length > mark.entries) finishSettledLint(w, settled, first && !w.blankFirst, end, mark)
  }
  return end
}

// Compare lint rounds against the representable tree and charge those reparses to the document budget.
function finishSettledLint(w: Writer, group: readonly Node[], first: boolean, end: number, mark: LossMark): void {
  const losses = w.losses.entries.slice(mark.entries)
  if (losses.some(entry => entry.code === 'writer-refused')) return
  // C2-W-040: quoting an opaque code value leaves its siblings in the original title.
  if (losses.every((entry, index) => entry.code === 'field-unspellable' && w.losses.steps?.get(entry) === '/value' &&
    w.losses.nodes[mark.entries + index]?.type === 'code')) return
  const start = w.work.chars
  try {
    finishWriterLint(w, group, first, end, start)
  } finally {
    w.work.spent += w.work.chars - start
  }
}

/** A quoted attribute shape can swallow a text quote until that quote itself is escaped. */
function restoreAttributeQuote(w: Writer, group: readonly Node[], first: boolean, mark: LossMark): void {
  const replaced: [TextNode, number[] | undefined][] = []
  const lost = new Set(w.losses.nodes.slice(mark.entries))
  for (const leaf of affectedLeaves(group, lost)) {
    if (leaf.type !== 'paragraph') continue
    for (let at = 0; at + 1 < leaf.children.length; at++) {
      const text = attributeQuoteText(leaf.children, at)
      if (text === null) continue
      const previous = w.escapes.get(text)
      const brace = text.value.length - 1
      w.escapes.set(text, [...(previous ?? []).filter((offset) => offset !== brace && offset !== brace - 1), brace - 1]
        .sort((a, b) => a - b))
      replaced.push([text, previous])
    }
  }
  if (replaced.length === 0) return
  const quoteTexts = new Set(replaced.map(([text]) => text))
  if (w.losses.entries.slice(mark.entries).some((entry, index) => entry.code !== 'field-unspellable' ||
    w.losses.steps?.get(entry) !== '/value' || !quoteTexts.has(w.losses.nodes[mark.entries + index] as TextNode))) {
    restoreEscapes(w, replaced)
    return
  }
  const lines = w.lines
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (readsBack(w, group, first)) rollBackLosses(w, mark)
  else {
    restoreEscapes(w, replaced)
    w.lines = lines
  }
}

/** The text before a smart quote swallowed by a quoted attribute shape, if present. */
function attributeQuoteText(children: ParagraphNode['children'], at: number): TextNode | null {
  const [text, quote] = children.slice(at, at + 2)
  return text?.type === 'text' && ATTRIBUTE_QUOTE_TEXT.test(text.value) &&
    quote?.type === 'smart_punctuation' && quote.kind === 'left_double_quote' && quote.source === DOUBLE_QUOTE ? text : null
}

/**
 * C2-W-075, C2-W-088 (carve#6813): a loss of the rounds is provisional. The group is taken with every verbatim
 * reference text where it then reads back, and otherwise with the authored source of its affected leaf blocks, the
 * first in document order with which it reads back. The rounds do not run again.
 */
function settleLosses(w: Writer, group: readonly Node[], first: boolean, mark: LossMark, references: boolean): void {
  const lines = w.lines
  if (references) {
    w.treeReferences.clear()
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (readsBack(w, group, first)) {
      rollBackLosses(w, mark)
      return
    }
    w.lines = lines
  }
  const leaves = affectedLeaves(group, new Set(w.losses.nodes.slice(mark.entries)))
  if (leaves.length === 0) return
  // The other blocks keep the spelling of the procedure, whose references are written from the tree.
  for (const node of verbatimReferences(w, group)) w.treeReferences.add(node)
  try {
    // First the blocks that did not read back; only where no state of those reads back, the other leaf blocks.
    const failing = new Set(leaves)
    const rest = affectedLeaves(group, null).filter((leaf) => !failing.has(leaf))
    const tested = { last: null as readonly string[] | null }
    if (authoredReadsBack(w, group, first, leaves, tested) || authoredReadsBack(w, group, first, rest, tested) ||
      authoredGroupReadsBack(w, group, first)) {
      rollBackLosses(w, mark)
      return
    }
    w.lines = lines
  } finally {
    w.authoredLeaves.clear()
    w.treeReferences.clear()
  }
}

/** A source-backed group can keep its full authored layout when leaf content cannot preserve lazy prefixes. */
function authoredGroupReadsBack(w: Writer, group: readonly Node[], first: boolean): boolean {
  const source = w.authored
  const start = group[0]?.pos?.startOffset
  const end = group[group.length - 1]?.pos?.endOffset
  if (source === null || start === undefined || end === undefined || start < 0 || end > source.length || end <= start) {
    return false
  }
  const authored = new TextDecoder().decode(source.subarray(start, end)).replaceAll('\r\n', '\n')
  // C2-W-016: a CR at a line end has no writer spelling, even in an authored fallback.
  if (/\r[ \t]*(?:\n|$)/u.test(authored)) return false
  const lines = authored.replace(/\n$/u, '').split('\n')
  const previous = w.lines
  w.lines = lines.map((line, at) => {
    const written = lines.length === previous.length ? previous[at] : undefined
    const core = written?.replace(/[ \t]+$/u, '')
    // The writer's earlier line keeps meaningful verbatim spaces; match its content before preserving them here.
    if (written !== undefined && /[ \t]$/u.test(written) && core !== undefined &&
      line.replace(/[ \t]+$/u, '').endsWith(core)) return line
    // Outside verbatim content only one space behind an odd backslash is the hard-break spelling.
    const trimmed = line.replace(/(\\*)[ \t]+$/u, (_, slashes: string) => slashes.length % 2 === 0 ? slashes : `${slashes} `)
    if (written === undefined) return trimmed
    let mismatch = 0
    while (mismatch < trimmed.length && trimmed[mismatch] === written[mismatch]) mismatch++
    if (mismatch === 0) return trimmed
    // Keep the writer's canonical host spacing when only one whitespace run differs on this authored line.
    const trimmedTail = trimmed.slice(mismatch).replace(/^[ \t]+/u, '')
    const writtenTail = written.slice(mismatch).replace(/^[ \t]+/u, '')
    return trimmedTail === writtenTail ? written : trimmed
  })
  return readsBack(w, group, first)
}

/**
 * C2-W-088: writes `leaves` as authored one more at a time in document order, keeping the earlier ones, and tells
 * whether a state reads back; the lines of that state stay written.
 */
function authoredReadsBack(w: Writer, group: readonly Node[], first: boolean, leaves: readonly Node[],
  tested: { last: readonly string[] | null }): boolean {
  let trials = 0
  for (const leaf of leaves) {
    if (trials >= MAX_VERBATIM_TRIALS || exhausted(w)) return false
    const content = authoredContent(w, leaf)
    if (content === null) continue
    w.authoredLeaves.set(leaf, content)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    // A block whose authored source is its spelling changes no byte, so the state is the one tested before.
    if (tested.last !== null && sameLines(w.lines, tested.last)) continue
    tested.last = w.lines.slice()
    trials++
    if (readsBack(w, group, first)) return true
  }
  return false
}

// C2-W-088: the leaf blocks whose authored source can stand in for their spelling, including table cell content.
const AUTHORED_LEAVES: ReadonlySet<string> = new Set(['paragraph', 'heading', 'definition_term', 'cell_paragraph'])

/** The leaf blocks of `group` in document order that hold a node of `lost` or stand below one; every one for null. */
function affectedLeaves(group: readonly Node[], lost: ReadonlySet<Node | null> | null): Node[] {
  const found: Node[] = []
  const pending: [Node, boolean][] = [...group].reverse().map((node) => [node, false])
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const [node, below] = item
    const inside = below || lost === null || lost.has(node)
    if (AUTHORED_LEAVES.has(node.type)) {
      if (inside || holdsLoss(lost!, node)) found.push(node)
      continue
    }
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) pending.push([children[at]!, inside])
  }
  return found
}

/** Whether one of the nodes `lost` is `block` or a node below it. */
function holdsLoss(lost: ReadonlySet<Node | null>, block: Node): boolean {
  const pending: Node[] = [block]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (lost.has(node)) return true
    for (const child of childNodes(node)) pending.push(child)
  }
  return false
}

/**
 * C2-W-088: the content of a leaf block as authored, from the sidecar's source: its inline nodes' byte range, each line
 * break without the container prefix that follows it and the spaces before it. Null where it cannot be cut out.
 */
function authoredContent(w: Pick<Writer, 'authored'>, leaf: Node): string | null {
  const children = childNodes(leaf)
  const range = byteRange(children)
  const source = w.authored
  if (source === null || range === null) return null
  const [from, to] = range
  // C2-B-010: a CR directly before an LF of the source is part of the line ending.
  const decode = (start: number, end: number): string =>
    new TextDecoder().decode(source.subarray(start, end)).replaceAll('\r\n', '\n')
  const breaks = lineBreaks(children)
  // A line break inside a node that holds no break node, as the alternative text of an image, loses the prefix the
  // break before it shows, or the first one, where its line holds it.
  let prefix = firstPrefix(breaks, decode)
  const quotes = quoteMarkers(source, from)
  let text = ''
  let at = from
  for (const node of breaks) {
    if (node.pos === undefined || node.pos.startOffset < at) return null
    const spelled = decode(node.pos.startOffset, node.pos.endOffset)
    const end = spelled.indexOf('\n')
    if (end < 0) {
      // A hard break at the end of the content spells only its backslash (C2-W-079).
      if (node.pos.endOffset !== to) return null
      text += `${withoutPrefixes(decode(at, node.pos.startOffset), prefix, quotes)}${spelled}`
      at = to
      continue
    }
    text += `${withoutPrefixes(decode(at, node.pos.startOffset), prefix, quotes)}${spelled.slice(0, end).replace(/[ \t\r]+$/u, '')}\n`
    prefix = spelled.slice(end + 1)
    at = node.pos.endOffset
  }
  text += withoutPrefixes(decode(at, to), prefix, quotes)
  return normalizeAuthoredContent(text, children, leaf, { source, from, prefix, quotes })
}

/** The source bytes from the first of `nodes` to the end of the last, or null where their positions do not give them. */
function byteRange(nodes: readonly Node[]): [number, number] | null {
  const from = nodes[0]?.pos?.startOffset
  const to = nodes.at(-1)?.pos?.endOffset
  return from === undefined || to === undefined || to < from ? null : [from, to]
}

/**
 * `text` with `prefix` taken off each line after the first that holds it. A line that does not, as one whose prefix
 * no break node showed, drops the leading quote markers `quotes` matches; a lazy line has none.
 */
function withoutPrefixes(text: string, prefix: string, quotes: RegExp | null): string {
  if (!text.includes('\n') || (prefix === '' && quotes === null)) return text
  return text.split('\n').map((line, at) => {
    if (at === 0) return line
    if (prefix !== '' && line.startsWith(prefix)) return line.slice(prefix.length)
    return quotes === null ? line : line.replace(quotes, '')
  }).join('\n')
}

/** The leading quote markers of a line, as many as stand before byte `from` on its line; null where none do. */
function quoteMarkers(source: Uint8Array, from: number): RegExp | null {
  let depth = 0
  for (let at = source.lastIndexOf(0x0a, from - 1) + 1; at < from; at++) if (source[at] === QUOTE_CODE) depth++
  return depth === 0 ? null : new RegExp(`^(?:[ \\t]*>[ \\t]?){1,${depth}}`, 'u')
}

/** The container prefix the first line break of `breaks` spells behind its line end, or '' where it shows none. */
function firstPrefix(breaks: readonly Node[], decode: (start: number, end: number) => string): string {
  const first = breaks[0]?.pos
  if (first === undefined) return ''
  const spelled = decode(first.startOffset, first.endOffset)
  const end = spelled.indexOf('\n')
  return end < 0 ? '' : spelled.slice(end + 1)
}

/** The soft and hard breaks below `nodes`, in document order. */
function lineBreaks(nodes: readonly Node[]): Node[] {
  const breaks: Node[] = []
  const pending: Node[] = [...nodes].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'soft_break' || node.type === 'hard_break') breaks.push(node)
    const below = childNodes(node)
    for (let at = below.length - 1; at >= 0; at--) pending.push(below[at]!)
  }
  return breaks
}

function writeGroupEscapes(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  group: readonly Node[]): number {
  // A failed text round has to restore the caret as well, even on unchecked writes.
  if ((run.path === 'plan' && run.check) || (group.some(hasTextMark) && caretLineEscapes(group).size > 0)) {
    return repairGroupStageB(w, run, document, from, first, group)
  }
  const end = writeSimpleSpanForest(w, run, group) ? from + group.length : writeOrdinaryGroup(w, run, document, from, first, group)
  const parses = w.parses
  finishWriterLint(w, document.children.slice(from, end), first && !w.blankFirst, end)
  // Like late pairs, a lint round that needs a parse was not decided by the plan alone.
  if (run.path === 'plan' && w.parses > parses) run.stats.repaired++
  return end
}

/** The references of the group whose sidecar holds their verbatim text (C2-W-075), in document order. */
export function verbatimReferences(w: ReadbackWriter, group: readonly Node[]): Node[] {
  const found: Node[] = []
  if (w.facts === null || w.facts.size === 0) return found
  const pending: Node[] = [...group].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && recordedRaw(w, node) !== undefined) found.push(node)
    // A caption is a slot, not a child, and its references take the same rounds.
    const caption = captionOf(node)
    if (caption !== undefined) pending.push(caption)
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!)
  }
  return found
}

export function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, at) => line === b[at])
}

// Past this many references a group whose verbatim texts do not read back together keeps the rest from the tree.
const MAX_VERBATIM_TRIALS = 32

/**
 * C2-W-088, C2-W-075 (carve-js#5201): the rounds wrote every reference from the tree, so the escapes outside a
 * reference never depend on its authored spelling, and a second `fmt` finds the same ones. The references then take
 * their verbatim text together where the group reads back with it, and otherwise one by one in document order.
 */
function takeVerbatimReferences(w: Writer, run: WriterRun, group: readonly Node[], first: boolean,
  references: readonly Node[], planned: boolean): void {
  const tree = w.lines
  // A group with a loss does not read back, so no verbatim text can be checked there: its references stay from the tree.
  if (w.lost.size > 0 && groupNodes(group).some((node) => w.lost.has(node))) return
  const trial = groupTrial(w, group, first, tree)
  w.treeReferences.clear()
  if (rewriteVerbatimTree(w, run, group, tree, trial)) return
  // A group the plan decided from the tree is checked by its plan with the verbatim texts, and parsed where the run checks.
  const decided = planned && plannedVerbatim(w, group, first, references)
  if (planned) trial.rewrite()
  if (decided && !run.check) return
  const paragraphs = referenceParagraphs(group, references)
  if (verbatimReads(w, paragraphs, trial)) return
  // As with a loss above: where the tree spelling itself does not read back, no trial can check a verbatim text.
  w.lines = tree
  if (!trial.reads()) return
  for (const node of references) w.treeReferences.add(node)
  if (paragraphs === null || !takeByParagraph(w, references, paragraphs, trial)) takeOneByOne(w, references, trial)
  w.treeReferences.clear()
}

/** Stage B preserves every verified escape; alternate internal paths retain their older prune trial. */
function rewriteVerbatimTree(w: Writer, run: WriterRun, group: readonly Node[], tree: string[], trial: GroupTrial): boolean {
  return trial.rewrite() || (run.path !== 'plan' && dropPrunedEscapes(w, group, tree) && trial.rewrite())
}

/** The writes and read-backs of one group's reference trials. */
interface GroupTrial {
  tree: string[]
  /** Writes the group, and whether that gives the lines of the rounds, which read back as they did. */
  rewrite(): boolean
  reads(): boolean
}

function groupTrial(w: Writer, group: readonly Node[], first: boolean, tree: string[]): GroupTrial {
  return {
    tree,
    rewrite: () => {
      resetLines(w)
      writeBlocks(w, group, '', 0, false)
      return sameLines(w.lines, tree)
    },
    reads: () => readsBack(w, group, first),
  }
}

/** Whether the group reads back with every verbatim text; a paragraph that does not settles it without a group parse. */
function verbatimReads(w: Writer, paragraphs: ReferenceParagraphs | null, trial: GroupTrial): boolean {
  if (paragraphs === null) return trial.reads()
  if (!paragraphsRead(w, paragraphs)) return false
  trial.rewrite()
  return trial.reads()
}

function takeOneByOne(w: Pick<Writer, 'treeReferences' | 'lines'>,
  references: readonly Node[], trial: GroupTrial): void {
  for (const node of references) w.treeReferences.add(node)
  let read = false
  for (const node of references.slice(0, MAX_VERBATIM_TRIALS)) {
    w.treeReferences.delete(node)
    read = trial.rewrite() || trial.reads()
    if (!read) w.treeReferences.add(node)
  }
  if (w.treeReferences.size === references.length) w.lines = trial.tree
  else if (!read) trial.rewrite()
}

/** The paragraphs below a group that hold its references, with the lines each takes from the tree once written. */
interface ReferenceParagraphs {
  of: Map<Node, Node>
  held: Map<Node, Node[]>
  tree: Map<Node, string[]>
}

/**
 * carve-js#5644: the trials of `takeOneByOne`, each read back on the paragraph that holds the reference rather than on
 * the group. Inline parsing does not reach across paragraphs, so they take the same texts. The group is read back once
 * with them; false, with every reference from the tree again, leaves the choice to the group trials.
 */
function takeByParagraph(w: Writer, references: readonly Node[], paragraphs: ReferenceParagraphs,
  trial: GroupTrial): boolean {
  let taken = 0
  for (const node of references.slice(0, MAX_VERBATIM_TRIALS)) {
    w.treeReferences.delete(node)
    if (paragraphReads(w, paragraphs, paragraphs.of.get(node)!)) taken++
    else w.treeReferences.add(node)
  }
  if (taken === 0) {
    w.lines = trial.tree
    return true
  }
  if (trial.rewrite() || trial.reads()) return true
  for (const node of references) w.treeReferences.add(node)
  return false
}

function writeParagraph(w: Writer, paragraph: Node): string[] {
  const mark = markLosses(w)
  resetLines(w)
  writeBlocks(w, [paragraph], '', 0, false)
  rollBackLosses(w, mark)
  return w.lines
}

function paragraphReads(w: Writer, paragraphs: ReferenceParagraphs, paragraph: Node): boolean {
  const tree = paragraphTree(w, paragraphs, paragraph)
  // The full group checks line-one restrictions. An isolated paragraph cannot assume that position.
  return sameLines(writeParagraph(w, paragraph), tree) || readsBack(w, [paragraph], false)
}

function paragraphTree(w: Writer, paragraphs: ReferenceParagraphs, paragraph: Node): string[] {
  let tree = paragraphs.tree.get(paragraph)
  if (tree !== undefined) return tree
  const held = paragraphs.held.get(paragraph)!
  const verbatim = held.filter((node) => !w.treeReferences.has(node))
  for (const node of verbatim) w.treeReferences.add(node)
  tree = writeParagraph(w, paragraph)
  for (const node of verbatim) w.treeReferences.delete(node)
  paragraphs.tree.set(paragraph, tree)
  return tree
}

function paragraphsRead(w: Writer, paragraphs: ReferenceParagraphs): boolean {
  for (const paragraph of paragraphs.held.keys()) if (!paragraphReads(w, paragraphs, paragraph)) return false
  return true
}

/**
 * The paragraph below the group that holds each reference. Null where one is outside a paragraph, or where the group
 * is a single paragraph and so its own check.
 */
function referenceParagraphs(group: readonly Node[], references: readonly Node[]): ReferenceParagraphs | null {
  if (group.length === 1 && group[0]!.type === 'paragraph') return null
  const of = paragraphsOf(group, new Set(references))
  if (of === null) return null
  const held = new Map<Node, Node[]>()
  for (const node of references) {
    const paragraph = of.get(node)!
    const list = held.get(paragraph)
    if (list === undefined) held.set(paragraph, [node])
    else list.push(node)
  }
  return { of, held, tree: new Map() }
}

function paragraphsOf(group: readonly Node[], wanted: ReadonlySet<Node>): Map<Node, Node> | null {
  const of = new Map<Node, Node>()
  const pending: [Node, Node | null][] = group.map((node) => [node, null])
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, above] = entry
    const paragraph = node.type === 'paragraph' ? node : above
    if (wanted.has(node)) {
      if (paragraph === null) return null
      of.set(node, paragraph)
    }
    for (const child of childNodes(node)) pending.push([child, paragraph])
  }
  return of.size === wanted.size ? of : null
}

/**
 * C2-W-089: where the plan of the bare group with the verbatim texts decides it and places the very escapes the rounds
 * placed outside the references, the group is written so without a parse, as a planned group is.
 */
function plannedVerbatim(w: Writer, group: readonly Node[], first: boolean, references: readonly Node[]): boolean {
  const inside = new Set<Node>()
  for (const node of references) for (const below of groupNodes([node])) inside.add(below)
  const placed = w.escapes
  const reported = w.losses.entries.length
  w.escapes = new Map()
  let decided = false
  try {
    const plan = planWrite(w, group, first)
    decided = planReason(w, group, plan, reported) === null && plan.respell.length === 0 &&
      sameOutside(plan.escapes, placed, inside) && sameOutside(placed, plan.escapes, inside)
  } finally {
    w.escapes = placed
  }
  return decided
}

/** Whether every escape of `a` on a text node outside `inside` is in `b`. */
function sameOutside(a: ReadonlyMap<TextNode, readonly number[]>, b: ReadonlyMap<TextNode, readonly number[]>,
  inside: ReadonlySet<Node>): boolean {
  for (const [node, offsets] of a) {
    if (inside.has(node) || offsets.length === 0) continue
    const other = b.get(node) ?? []
    if (!offsets.every((at) => other.includes(at))) return false
  }
  return true
}
