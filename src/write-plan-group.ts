// Plan groups, pairing, references, and ordered repair attempts.
import { loseLineEnds } from './write-line-end-cr.ts'
import {
  ATTRIBUTE_QUOTE_TEXT, BRACKET_OPEN, CLOSE_BRACE, DOUBLE_DASH_RUN, DOUBLE_QUOTE, EDITORIAL_MARK, EDITORIAL_OPEN, EMPTY_LABEL_END,
  ESCAPED_DASH, ESCAPE_MARK, MARK, OPEN_BRACE, isBareMark,
} from './write-tables.ts'
import {
  captionOf, childNodes, type DocumentNode, forEachSlot, inlineTitleOf, isInlineParent, type Node,
  type SmartPunctuationNode, type TextNode, writtenCaption, writtenInlines,
} from './ast.ts'
import { authoredContent, authoredGroupSource, authoredSlot, isAuthoredBlock, MISSING_POSITION } from './write-authored-content.ts'
import { escapeAuthoredLines } from './write-authored-lint.ts'
import { RecoveryLimit } from './write-readback.ts'
import { cellSpelling } from './write-table.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { chargeReadback, exhausted } from './write-check.ts'
import { caretLineEscapes } from './write-carets.ts'
import { hasTextMark } from './write-lint.ts'
import { bareNoteCarets, groupEnd, spellJoinedSigns, spellPendingNotes } from './write-group-shape.ts'
import { leavesKindBare } from './write-kinds.ts'
import { addAsked } from './write-layout-sidecar.ts'
import { type Asked, pairEscapes } from './write-pairs.ts'
import {
  acceptReadback, addPlanned, alignRecoveredTables, authoredGroupReadsBack,
  finishRecoveredRows, groupEqual, roundSources,
  noteReason, onlyAtomAttributeLosses, planReason, plannedCrLoss, sourceSlots, planWrite, readsBack,
  readsBackLazily, repairableNodes, type RepairTarget, restoreEscapes, retryRecordedRows, settledPlan,
} from './write-plan-readback.ts'
import type { Plan } from './write-plan.ts'
import { dropPrunedEscapes } from './write-prune-rounds.ts'
import { bracedNameEscapes, inHyphenRun } from './write-prune-scan.ts'
import { deferredPlainFallback, dropPlainFallback, finishSettledLint, repairGroupStageB } from './write-repair-stageb.ts'
import { groupNodes, refuseRepair, repairBudget, resetLines } from './write-repair-state.ts'
import {
  lose, type LossMark, markLosses, recordedRaw, type ReadbackWriter, type RepairChoices, type RepairWriter,
  rollBackLosses, type Writer,
} from './write-state.ts'

type GroupChoices = RepairChoices & Pick<Writer, 'prunedFrom' | 'bracedAnyway' | 'reportedBraceKinds' | 'reportedStarEscapes'>
type EarlyWriter = GroupChoices & RepairWriter & Pick<Writer, 'blankFirst' | 'parsed' | 'lines' | 'probes'>
import {
  beyondSourceDepth, finishWriterLint, MAX_PAIR_ROUNDS, repairGroup, restoreGroup, saveGroup, writeOrdinaryGroup,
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
  if (w.noteCarets.size > 0) w.noteCarets = new Set()
  w.prunedFrom.clear()
  w.reportedBraceKinds.clear()
  w.reportedStarEscapes.clear()
  if (w.bracedAnyway.size > 0) w.bracedAnyway = new Set()
  if (w.forms.size > 0) w.forms.clear()
  if (w.attempts.size > 0) w.attempts.clear()
}

export interface EarlyState {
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
  const planned = run.stats.planned
  let end: number
  if (references.length === 0) end = writeGroupEscapes(w, run, document, from, first, group)
  else {
    w.verbatimRefs = false
    try {
      end = writeGroupEscapes(w, run, document, from, first, group)
    } finally {
      w.verbatimRefs = true
    }
    takeVerbatimReferences(w, run, document.children.slice(from, end), first && !w.blankFirst, references,
      run.stats.planned > planned)
  }
  if (w.losses.entries.length > mark.entries && !plannedCrLoss(w, mark, run.stats.planned > planned)) {
    settleGroup(w, document.children.slice(from, end), first, mark, references.length > 0, end)
  }
  dropPlainFallback(w)
  if (w.losses.entries.length > mark.entries) {
    spellJoinedSigns(w, document, document.children.slice(from, end), first && !w.blankFirst, end, mark)
  }
  if (w.losses.entries.length > mark.entries) {
    spellPendingNotes(w, document, document.children.slice(from, end), first && !w.blankFirst, end, mark, false)
  }
  loseLineEnds(w, document.children.slice(from, end), mark.entries)
  if (w.losses.entries.length > mark.entries) {
    finishSettledLint(w, document.children.slice(from, end), first && !w.blankFirst, end, mark)
  }
  return end
}

/** C2-W-133: charge every post-repair parse once, including a deferred plain fallback. */
function settleGroup(w: Writer, group: DocumentNode['children'], first: boolean, mark: LossMark, references: boolean, end: number): void {
  const size = w.lines.reduce((total, line) => total + line.length + 1, 0)
  const budget = repairBudget(w, size)
  const host = group[0]
  if (!host || w.losses.entries.slice(mark.entries).some(entry => entry.code === 'writer-refused')) return
  const start = w.work.chars
  const lines = w.lines
  w.work.recoveryLimit = start + budget - w.work.spent
  try {
    let verified = false
    if (w.facts !== null || w.authored !== null) {
      verified = settleLosses(w, group, first && !w.blankFirst, mark, references, end)
      if (!verified && !exhausted(w) && deferredPlainFallback(w, group, first)) {
        acceptReadback(w, group, mark)
        verified = true
      }
    }
    if (!verified && !exhausted(w) && w.losses.entries.length > mark.entries) {
      restoreAttributeQuote(w, group, first && !w.blankFirst, mark, end)
    }
  } catch (error) {
    if (!(error instanceof RecoveryLimit)) throw error
    w.lines = lines
    refuseRepair(w, host)
  } finally {
    w.work.spent += w.work.chars - start
    delete w.work.recoveryLimit
  }
}

/** A quoted attribute shape can swallow a text quote until that quote itself is escaped, which no parse asks for. */
function restoreAttributeQuote(w: Writer, group: readonly Node[], first: boolean, mark: LossMark, end: number): void {
  if (w.losses.entries.slice(mark.entries).some((entry) => entry.code === 'writer-refused')) return
  const replaced = attributeQuoteTexts(group).map((text): [TextNode, number[] | undefined] => [text, w.escapes.get(text)])
  if (replaced.length === 0) return
  // A lost attribute can hide the lost quote it belongs to, so the last parse decides.
  if (onlyAtomAttributeLosses(w, mark.entries) && w.parsed !== null && groupEqual(w, group, w.parsed.children)) return
  for (const [text, previous] of replaced) {
    const brace = text.value.length - 1
    w.escapes.set(text, [...(previous ?? []).filter((offset) => offset !== brace && offset !== brace - 1), brace - 1]
      .sort((a, b) => a - b))
  }
  const lines = w.lines
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (readsBack(w, group, first)) {
    acceptReadback(w, group, mark)
    // With a loss left, `finishSettledLint` follows.
    if (w.losses.entries.length === mark.entries) lintVerified(w, group, first, end)
  } else {
    restoreEscapes(w, replaced)
    w.lines = lines
  }
}

/** The lint of a spelling that reads back, which stays where the budget ends in the lint. */
function lintVerified(w: Writer, group: readonly Node[], first: boolean, end: number): void {
  const { lines } = w
  try {
    finishWriterLint(w, group, first, end)
  } catch (error) {
    if (!(error instanceof RecoveryLimit)) throw error
    w.lines = lines
    if (group[0] !== undefined) refuseRepair(w, group[0])
  }
}

/** Whether a sign is the opening quote that is spelled as `mark`. */
const isOpeningQuote = ({ kind, source }: SmartPunctuationNode, mark: string | undefined): boolean =>
  source === mark && kind === (mark === DOUBLE_QUOTE ? 'left_double_quote' : 'left_single_quote')

/** The texts before a smart quote that a quoted attribute shape can swallow, in every slot of the group. */
function attributeQuoteTexts(group: readonly Node[]): TextNode[] {
  const found: TextNode[] = []
  const add = (children: readonly Node[]): void => {
    for (const [at, text] of children.entries()) {
      const quote = children[at + 1]
      if (text.type === 'text' && quote?.type === 'smart_punctuation' && isOpeningQuote(quote, text.value.at(-2)) &&
        ATTRIBUTE_QUOTE_TEXT.test(text.value)) found.push(text)
    }
  }
  for (const node of groupNodes(group)) forEachSlot(node, add)
  return found
}

/**
 * C2-W-075, C2-W-088 (carve#6813): a loss of the rounds is provisional. The group is taken with every verbatim
 * reference text where it then reads back, and otherwise with the authored source of its affected leaf blocks, the
 * first in document order with which it reads back. The rounds do not run again.
 */
function settleLosses(w: Writer, group: DocumentNode['children'], first: boolean, mark: LossMark,
  references: boolean, end: number): boolean {
  const lines = w.lines
  if (references) {
    w.treeReferences.clear()
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (readsBack(w, group, first)) {
      acceptReadback(w, group, mark)
      return true
    }
    w.lines = lines
  }
  const lost = repairableNodes(w, group, first, mark)
  if (lost === null) return true
  const leaves = affectedLeaves(group, lost)
  // Missing inline positions still allow a verified group trial. A known terminal CR has no spelling (C2-W-016).
  if (!leaves.some((leaf) => isAuthoredBlock(leaf) || authoredContent(w.authored, leaf) !== null)) return false
  // The other blocks keep the spelling of the procedure, whose references are written from the tree.
  for (const node of verbatimReferences(w, group)) w.treeReferences.add(node)
  const { facts, wrapPoints, wrapStarts, escapes } = w
  try {
    // First the blocks that did not read back; only where no state of those reads back, the other leaf blocks.
    w.trialSpellings = new Map()
    const failing = new Set(leaves)
    // Already verified inline slots outside the leaf blocks of C2-W-088 keep their canonical spelling.
    const rest = affectedLeaves(group, null).filter((leaf) => isAuthoredBlock(leaf) && !failing.has(leaf))
    const tested = authoredTrials(w, group, first)
    if (failingReadsBack(w, group, first, leaves, tested) || retryRecordedRows(w, group, first) ||
      readsBackLazily(w, group, first) ||
      authoredReadsBack(w, group, first, rest, tested, false)) {
      restoreRecoveredReferences(w, group, first)
      const lint = () => { if (!isAllAuthored(w, group)) finishWriterLint(w, group, first, end) }
      finishRecoveredRows(w, group, first, facts === null ? escapes : null, tested.content, lint)
      acceptReadback(w, group, mark)
      return true
    }
    if (authoredGroupReadsBack(w, group, first, tested.content)) {
      escapeAuthoredLines(w, group, first, { isExhausted: () => exhausted(w), holds: () => readsBack(w, group, first) })
      alignRecoveredTables(w, group, first)
      acceptReadback(w, group, mark)
      return true
    }
    w.lines = lines
    return false
  } finally {
    if (facts === null) {
      w.facts = facts
      w.wrapPoints = wrapPoints
      w.wrapStarts = wrapStarts
    }
    w.trialSpellings = null
    w.lazyPrefixes = undefined
    w.authoredLeaves.clear()
    w.authoredStarts.clear()
    w.authoredRanges.clear()
    w.treeReferences.clear()
  }
}

/** After the leaf repair verifies, the usual C2-W-075 trials can check the references in context. */
function restoreRecoveredReferences(w: Writer, group: readonly Node[], first: boolean): void {
  if (!w.treeReferences.size) return
  const references = [...w.treeReferences]
  w.treeReferences.clear()
  if (!w.authoredLeaves.size) return
  const trial = groupTrial(w, group, first, w.lines)
  if (!trial.rewrite() && !trial.reads()) takeOneByOne(w, references, trial)
}

interface AuthoredTrials {
  last: readonly string[] | null
  content: (leaf: Node) => string | null
}

/** Recover missing positions once per group. Only the affected slot takes its source, so sibling edits and spacing survive. */
function authoredTrials(w: Writer, group: readonly Node[], first: boolean): AuthoredTrials {
  let positioned: ((leaf: Node) => string | null) | undefined
  return {
    last: null,
    content(leaf) {
      const content = authoredSlot(w, w.authored, leaf, leaf)
      if (content !== MISSING_POSITION) return content
      positioned ??= positionedContent(w, group, first)
      return positioned(leaf)
    },
  }
}

function positionedContent(w: Writer, group: readonly Node[], first: boolean): (leaf: Node) => string | null {
  if (w.authored && group.some(node => !node.pos)) {
    // Match all top-level siblings once, before a stale layout index can restrict the search to a deleted block.
    return w.originalSlotContent ??= sourceSlots(w, [...w.topBlocks.keys()],
      new TextDecoder('utf-8', { ignoreBOM: true }).decode(w.authored), 0)
  }
  const range = authoredGroupSource(w, group)
  if (range === null) return () => null
  const lead = first ? '' : '\n'
  return sourceSlots(w, group, lead + range.source, range.start - lead.length)
}

/**
 * C2-W-088: writes `leaves` as authored one more at a time in document order, keeping the earlier ones, and tells
 * whether a state reads back; the lines of that state stay written.
 */
function authoredReadsBack(w: Writer, group: readonly Node[], first: boolean, leaves: readonly Node[],
  tested: AuthoredTrials, failing: boolean): boolean {
  let trials = 0
  for (const [at, leaf] of leaves.entries()) {
    if (trials >= MAX_VERBATIM_TRIALS || exhausted(w)) return false
    const lastTrial = failing && trials === MAX_VERBATIM_TRIALS - 1
    if (!selectAuthoredLeaf(w, leaf, tested.content(leaf)) && !lastTrial) continue
    // Only failing leaves share the final trial. Keep unrelated siblings canonical.
    if (lastTrial && at + 1 < leaves.length) continue
    trials++
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    // A block whose authored source is its spelling changes no byte, so the state is the one tested before.
    if (tested.last !== null && sameLines(w.lines, tested.last)) continue
    tested.last = w.lines.slice()
    if (readsBack(w, group, first)) return true
  }
  return false
}

/** `authoredReadsBack` of the blocks that did not read back. */
function failingReadsBack(w: Writer, group: readonly Node[], first: boolean, leaves: readonly Node[],
  tested: AuthoredTrials): boolean {
  return leaves.length <= MAX_VERBATIM_TRIALS && misreadsCaption(w, group, first, leaves.at(-1))
    ? authoredReadsBackTogether(w, group, first, leaves, tested)
    : authoredReadsBack(w, group, first, leaves, tested, true)
}

/**
 * The last state of `authoredReadsBack`, for a group in which no state before it reads back. The reads that this saves
 * stay part of the work budget (C2-W-133).
 */
function authoredReadsBackTogether(w: Writer, group: readonly Node[], first: boolean, leaves: readonly Node[],
  tested: AuthoredTrials): boolean {
  const source = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  for (let before = leaves.length - 1; before > 0; before--) chargeReadback(w, source)
  if (exhausted(w)) return false
  for (const leaf of leaves) selectAuthoredLeaf(w, leaf, tested.content(leaf))
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (tested.last !== null && sameLines(w.lines, tested.last)) return false
  tested.last = w.lines.slice()
  return readsBack(w, group, first)
}

/**
 * Whether the parse of the written group holds another caption than its only block. A caption starts at the only line of
 * the group that starts with `^` and reads nothing above it, so no other spelling of the block repairs it.
 */
function misreadsCaption(w: Writer, group: readonly Node[], first: boolean, last: Node | undefined): boolean {
  const host = group.length === 1 ? group[0] : undefined
  const caption = host && writtenCaption(host)
  const parsed = w.parsed
  if (!host || !caption || !parsed || parsed.children.length !== 1 || childNodes(caption)[0] !== last) return false
  if (roundSources.get(parsed) !== `${first ? '' : '\n'}${w.lines.join('\n')}\n`) return false
  if (w.lines.filter((line) => line.startsWith('^')).length !== 1 || w.lines.some((line) => line.includes('\r'))) return false
  const read = parsed.children[0] && writtenCaption(parsed.children[0])
  return read !== undefined && !groupEqual(w, childNodes(caption), childNodes(read))
}

/** Whether every text of `group` stands in a leaf block written as authored, which the lint leaves as it is. */
function isAllAuthored(w: Writer, group: readonly Node[]): boolean {
  if (w.authoredLeaves.size === 0) return false
  const pending: Node[] = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') return false
    // A title is the authored part of its host, whose blocks stand beside it.
    if (w.authoredLeaves.has(node) && inlineTitleOf(node) === undefined) continue
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
  return true
}

/** Skip a redundant spelling before it consumes a whole-group rewrite. */
function selectAuthoredLeaf(w: Writer, leaf: Node, content: string | null): boolean {
  if (content === null) return false
  const spelling = leaf.type === 'cell_paragraph' ? cellSpelling(childNodes(leaf), content) : content
  if (spelling === w.trialSpellings?.get(leaf)) return false
  w.authoredLeaves.set(leaf, content)
  return true
}

/** The leaf blocks of `group` in document order that hold a node of `lost` or stand below one; every one for null. */
function affectedLeaves(group: readonly Node[], lost: ReadonlySet<RepairTarget> | null): Node[] {
  const found: Node[] = []
  const pending: [Node, boolean][] = [...group].reverse().map((node) => [node, false])
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const [node, below] = item
    const inside = below || lost?.has(node) === true
    // Visit the caption after the body, even when the host itself is a leaf (an image paragraph).
    const caption = writtenCaption(node)
    if (caption !== undefined) pending.push([caption, inside])
    // A title precedes the body and can be restored independently of its blocks.
    const title = inlineTitleOf(node)
    if (title !== undefined && (inside || holdsLoss(lost, title))) found.push(node)
    if (isInlineParent(node)) {
      if (inside || holdsLoss(lost, node.children)) found.push(node)
      continue
    }
    const children = childNodes(node)
    for (let at = children.length - 1; at >= 0; at--) pending.push([children[at]!, inside])
  }
  return found
}

/** Whether a written inline or one of its descendants failed to read back. */
function holdsLoss(lost: ReadonlySet<RepairTarget> | null, nodes: readonly Node[]): boolean {
  if (lost === null || lost.has(nodes)) return true
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (lost.has(node)) return true
    for (const child of writtenInlines(node)) pending.push(child)
  }
  return false
}

function writeGroupEscapes(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  group: readonly Node[]): number {
  // A failed text round has to restore the caret as well, even on unchecked writes.
  if ((run.path === 'plan' && run.check) || (group.some(hasTextMark) && caretLineEscapes(group).size > 0)) {
    const lost = w.losses.entries.length
    const end = repairGroupStageB(w, run, document, from, first, group)
    if (w.losses.entries.length === lost) bareNoteCarets(w, group, first && !w.blankFirst, end)
    return end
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
  /** The blocks of the group itself, which stand outside every container. */
  top: ReadonlySet<Node>
}

/** C2-B-081: alone at column 0 the text of a nested paragraph could read as a definition, so it is tested in a container. */
function isolated(paragraphs: ReferenceParagraphs, paragraph: Node): Node {
  return paragraphs.top.has(paragraph) || paragraph.type !== 'paragraph' ? paragraph : { type: 'block_quote', children: [paragraph] }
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
  const block = isolated(paragraphs, paragraph)
  return sameLines(writeParagraph(w, block), tree) || readsBack(w, [block], false)
}

function paragraphTree(w: Writer, paragraphs: ReferenceParagraphs, paragraph: Node): string[] {
  let tree = paragraphs.tree.get(paragraph)
  if (tree !== undefined) return tree
  const held = paragraphs.held.get(paragraph)!
  const verbatim = held.filter((node) => !w.treeReferences.has(node))
  for (const node of verbatim) w.treeReferences.add(node)
  tree = writeParagraph(w, isolated(paragraphs, paragraph))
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
  return { of, held, tree: new Map(), top: new Set(group) }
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
