// Repair written groups, compare readback, and bound repeat attempts.
import { sameStructure } from './write-structure.ts'
import { CELL_PIPE, OPEN_BRACE } from './write-tables.ts'
import { pushAll } from './arrays.ts'
import { joinedValue, leadingTexts } from './write-check-openers.ts'
import { beyondParserLevels, nodeLevels } from './ast-validate.ts'
import { childNodes, type DocumentNode, forEachSlot, type Node, type TextNode } from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { caretLineEscapes } from './write-carets.ts'
import { advanceChain, type Chain, createChain, startRound, watchRound } from './write-chain.ts'
import {
  chargeReadback, type Check, compareBlocks, createCheck,
  earlyLoneNoteBrackets, earlyTextNoteClosers,
  escapeOpeners, exhausted,
  parseChunk,
  simpleSpanForest,
} from './write-check.ts'
import { dropStandIns } from './write-check-unopened.ts'
import { counterPairs, counterReadsBack, counterReportedKinds, treePairs } from './write-counter-model.ts'
import { groupEnd, onlyUnspelledLost } from './write-group-shape.ts'
import { withLinkSpellings } from './write-link-spellings.ts'
import { withLeadingComments } from './write-leading-comments.ts'
import { addAsked, addEscapes } from './write-layout-sidecar.ts'
import { breaksAlone } from './write-lint-alone.ts'
import { addMissingCaretEscapes, askForText, hasTextMark, lintCandidates } from './write-lint.ts'
import { EARLY_FINAL, EARLY_PAIRS, LATE_PAIRS, NO_PAIRS, pairEscapes, pairReach, type Asked } from './write-pairs.ts'
import { memoPass, type PassMemo, type PassRun, type Snapshot } from './write-passes.ts'
import {
  compareWithRepair,
  EARLY,
  type GroupPairs, planGroup,
  repairPairEscapes,
  restoreEarlyState,
  saveEarlyState,
  verbatimReferences,
} from './write-plan-group.ts'
import {
  dropRestoredRequests, groupEqual, readsBack, recoveredRead, roundSources, writerEqual,
} from './write-plan-readback.ts'
import { placeOpenedLineEscapes } from './write-check-stageb.ts'
import { pruneGroupEscapes } from './write-prune-rounds.ts'
import { matchesGroup } from './write-prune-scan.ts'
import {
  dropLinkFallback, groupNodes, type RepairHistory, refuseRepair, repeatedRepair, resetLines, withinRepairBudget,
  settle,
} from './write-repair-state.ts'
import {
  lose, type LossMark, loseUnread, markLosses, type PlanWriter, type RepairChoices, type RepairWriter,
  rollBackLosses, type Writer,
} from './write-state.ts'

type GroupSnapshotWriter = PlanWriter & RepairWriter & RepairChoices & Pick<Writer,
  'reportedBraceKinds' | 'reportedStarEscapes' | 'blankFirst' | 'parsed'>
type GroupEquality = Pick<Writer, 'abbreviations' | 'linkKeys' | 'lineFeedValues'>
import type { WriterRun } from './write.ts'
function deferPairs(reach: number, group: readonly Node[], wraps: Writer['wrapPoints']): boolean {
  if (reach === NO_PAIRS) return false
  // Only the final cell layout separates pairs on opposite sides of a wrap.
  return group.some(hasTextMark) || (wraps !== null && groupNodes(group).some(node => node.type === 'text' && wraps.has(node)))
}

export function writeOrdinaryGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  group: readonly Node[]): number {
  addEscapes(w, earlyTextNoteClosers(group, w).filter(([node, at]) => !(w.escapes.get(node) ?? []).includes(at)))
  const reach = pairReach(group, w.escapes, EARLY)
  // A text request may invalidate the whole C2-W-146 round. Defer pair placement
  // until the common readback so unchecked writes restore both kinds together.
  if (deferPairs(reach, group, w.wrapPoints)) {
    EARLY.clear()
    return writeGroupOnce(w, run, document, from, first, { late: false, settled: false, final: null })
  }
  // Pair rules depend on text and escapes already chosen, so place their ordinary escapes before
  // the first write. The check below still handles a pair exposed by a later repair choice.
  let placedEarly = reach === EARLY_PAIRS || reach === EARLY_FINAL
  const escapedEarly = EARLY.size > 0
  const saved = escapedEarly ? saveEarlyState(w) : null
  if (escapedEarly) {
    addAsked(w, EARLY)
    EARLY.clear()
  }
  const final = reach === EARLY_FINAL ? new Map([...w.escapes].map(([node, offsets]) => [node, [...offsets]])) : null
  const planned = run.stats.planned
  // An early escape can expose a later opener, as in `_b _c_` after escaping the first `_`: the plan tests for it.
  const pairs: GroupPairs = { late: reach === LATE_PAIRS || escapedEarly, settled: false, final }
  let end = writeGroupOnce(w, run, document, from, first, pairs)
  if (saved !== null && w.losses.entries.length > saved.losses.entries) {
    restoreEarlyState(w, saved)
    pairs.late = false
    end = writeGroupOnce(w, run, document, from, first, pairs)
    placedEarly = false
  }
  if (reach === NO_PAIRS || pairs.settled || (placedEarly && !escapedEarly && run.path === 'plan' && run.stats.planned > planned)) {
    return end
  }
  return repairPairEscapes(w, run, document, from, first, end)
}

/** A formable forest with only unmatched bracket openers has one source and no structural repair choice. */
export function writeSimpleSpanForest(w: Writer, run: WriterRun, group: readonly Node[]): boolean {
  if (run.path !== 'plan') return false
  const knownEscapes = simpleSpanForest(group)
  if (knownEscapes.size === 0) return false
  for (const [node, offsets] of knownEscapes) w.escapes.set(node, offsets)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  run.stats.planned++
  run.stats.work.push([w.lines.reduce((total, line) => total + line.length + 1, 0), 0])
  return true
}

/** The choices of the group a pair round can take back; the losses of the document are a mark, not a copy. */
export interface SavedGroup {
  end: number
  lines: string[]
  escapes: Map<TextNode, number[]>
  reportedBraceKinds: Set<string>
  reportedStarEscapes: Map<TextNode, Set<number>>
  forms: Map<Node, number>
  glued: Set<Node>
  /** The pairs braced for their content or place: a pass that starts again from here writes them anew. */
  bracedAnyway: Set<Node>
  attempts: Writer['attempts']
  blankFirst: boolean
  losses: LossMark
  parsed: DocumentNode | null
}

export function saveGroup(w: GroupSnapshotWriter, end: number): SavedGroup {
  return {
    end, lines: [...w.lines], escapes: new Map([...w.escapes].map(([node, at]) => [node, [...at]])),
    reportedBraceKinds: new Set(w.reportedBraceKinds),
    reportedStarEscapes: new Map([...w.reportedStarEscapes].map(([node, at]) => [node, new Set(at)])),
    forms: new Map(w.forms),
    glued: new Set(w.glued), bracedAnyway: new Set(w.bracedAnyway), attempts: new Map(w.attempts), blankFirst: w.blankFirst,
    losses: markLosses(w), parsed: w.parsed,
  }
}

export function restoreGroup(w: GroupSnapshotWriter, saved: SavedGroup): number {
  w.lines = saved.lines
  w.escapes = saved.escapes
  w.reportedBraceKinds = saved.reportedBraceKinds
  w.reportedStarEscapes = saved.reportedStarEscapes
  w.forms = saved.forms
  w.glued = saved.glued
  w.bracedAnyway = new Set(saved.bracedAnyway)
  w.attempts = saved.attempts
  w.blankFirst = saved.blankFirst
  rollBackLosses(w, saved.losses)
  w.parsed = saved.parsed
  return saved.end
}

export const MAX_PAIR_ROUNDS = 64

function writeGroupOnce(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  pairs: GroupPairs): number {
  // C2-W-002: the losses that the first write reports count for the repair that follows a plan with no decision.
  const reported = w.losses.entries.length
  w.planWhy = null
  const attempted = attemptPlan(w, run, document, from, first, pairs)
  if (attempted?.done) return attempted.end
  run.stats.repaired++
  const work = w.work.chars
  const saved = w.planWhy === 'kind' ? saveGroup(w, groupEnd(w, document.children, from)) : null
  let end = w.planWhy === 'depth cap' && attempted?.bare === null
    ? repairBareAlts(w, document, from, first, reported) : repairGroup(w, document, from, first, reported)
  if (saved !== null && !passSettled(w, document.children.slice(from, end), first, reported)) {
    end = planInstead(w, run, document, from, first, pairs, saved, reported)
  }
  run.stats.work.push([w.lines.reduce((total, line) => total + line.length + 1, 0), w.work.chars - work])
  return end
}

function attemptPlan(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  pairs: GroupPairs): { done: boolean, end: number, bare: SavedGroup | null } | null {
  if (run.path === 'repair') return null
  const end = groupEnd(w, document.children, from)
  // The `both` path compares with a repair from the escapes before the plan, which `planGroup` changes in place.
  const before = run.path === 'both' ? new Map(w.escapes) : w.escapes
  const bare = run.path === 'plan' && w.facts !== null && w.authored !== null &&
    document.children.slice(from, end).some(hasFullReference) ? saveGroup(w, end) : null
  if (planGroup(w, run, document.children.slice(from, end), first, pairs)) {
    run.stats.planned++
    return { done: true, end: run.path === 'both' ? compareWithRepair(w, run, document, from, first, before) : end, bare }
  }
  // A failed plan with explicit references has no final key restoration yet. Run the rounds from its bare spelling.
  if (bare !== null && w.planWhy === 'depth cap') restoreGroup(w, bare)
  const work = w.work.chars
  if (run.path === 'plan' && authoredCappedParagraph(w, document, from, end, first)) {
    run.stats.repaired++
    run.stats.work.push([w.lines.reduce((total, line) => total + line.length + 1, 0), w.work.chars - work])
    return { done: true, end, bare }
  }
  return { done: false, end, bare }
}

/** Test the authored fallback early when the initial tree spelling has fewer event pairs than intended. */
function authoredCappedParagraph(w: Writer, document: DocumentNode, from: number, end: number, first: boolean): boolean {
  if (w.planWhy !== 'line start [' && w.planWhy !== 'depth cap') return false
  const source = authoredParagraphSource(w, document, from, end, first)
  if (source === null) return false
  const paragraph = document.children[0]!
  if (hasFullReference(paragraph)) return false
  const wanted = treePairs(paragraph)
  const got = counterPairs(w.lines)
  if (wanted === null || got === null || got.length >= wanted.length) return false
  const saved = saveGroup(w, end)
  w.lines = source.slice(0, -1).split('\n')
  if (readsBack(w, [paragraph], first)) return true
  restoreGroup(w, saved)
  return false
}

/** The event-pair shortcut does not model restoration of explicit reference keys (C2-W-075). */
function hasFullReference(paragraph: Node): boolean {
  const pending = [paragraph]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.refForm === 'full') return true
    pushAll(pending, childNodes(node))
  }
  return false
}

function authoredParagraphSource(w: Pick<Writer, 'authored' | 'facts' | 'linkKeys' | 'abbreviations' | 'extensions'>,
  document: DocumentNode, from: number, end: number,
  first: boolean): string | null {
  if (!first || from !== 0 || end !== 1 || document.children.length !== 1 ||
    document.children[0]?.type !== 'paragraph' || w.authored === null || w.facts === null ||
    w.linkKeys.size > 0 || w.abbreviations.size > 0 || w.extensions.length > 0) return null
  return simpleAuthoredText(w.authored)
}

function simpleAuthoredText(authored: Uint8Array): string | null {
  const source = new TextDecoder().decode(authored)
  return /^[ \n\uFEFF]/u.test(source) || !source.endsWith('\n') || source.endsWith('\n\n') ||
    /[\\\r\t]/u.test(source) || / +\n/u.test(source)
    ? null : source
}

/** C2-W-010: where the rounds lose a node of a group the plan writes whole, the plan's form is taken. */
function planInstead(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean, pairs: GroupPairs,
  saved: SavedGroup, reported: number): number {
  restoreGroup(w, saved)
  w.planKinds = true
  try {
    if (planGroup(w, run, document.children.slice(from, saved.end), first, pairs)) return saved.end
  } finally {
    w.planKinds = false
  }
  // The losses of the rounds were taken back with the group, so the rounds run again rather than restore them.
  restoreGroup(w, saved)
  w.planWhy = null
  return repairGroup(w, document, from, first, reported)
}

/**
 * C2-W-075 (carve#6813): a pass of the rounds settles the group where it reports no loss, and also where its losses are
 * only those of its temporary form: the group written with the verbatim reference texts reads back.
 */
function passSettled(w: Writer, group: readonly Node[], first: boolean, reported: number): boolean {
  if (w.losses.entries.length === reported) return true
  if (onlyUnspelledLost(w, group, first, reported)) return true
  if (w.facts === null || w.verbatimRefs || !onlyKeysLost(w, reported)) return false
  const lines = w.lines
  const tree = new Set(w.treeReferences)
  w.treeReferences.clear()
  w.verbatimRefs = true
  try {
    if (verbatimReferences(w, group).length === 0) return false
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    return readsBack(w, group, first && !w.blankFirst)
  } finally {
    w.verbatimRefs = false
    for (const node of tree) w.treeReferences.add(node)
    w.lines = lines
  }
}

/** C2-W-075: a key difference is no loss of the temporary form; a node that did not form is one (carve#7199). */
function onlyKeysLost(w: Pick<Writer, 'losses'>, reported: number): boolean {
  return w.losses.entries.slice(reported).every((entry) => w.losses.steps?.get(entry) === '/key')
}

/**
 * C2-I-118: past the depth cap the brackets of an alt text are text, and the backslash a bracket without a partner
 * takes elsewhere removes an opener and moves the cap. Such a group is repaired with bare alt brackets first, and as
 * usual where that reports a loss.
 */
function repairBareAlts(w: Writer, document: DocumentNode, from: number, first: boolean, reported: number): number {
  const saved = saveGroup(w, groupEnd(w, document.children, from))
  w.bareAlts = true
  let end: number
  try {
    end = repairGroup(w, document, from, first, reported)
  } finally {
    w.bareAlts = false
  }
  if (passSettled(w, document.children.slice(from, end), first, reported)) return end
  restoreGroup(w, saved)
  return repairGroup(w, document, from, first, reported)
}

/**
 * C2-W-089: the group is parsed again and written again until it reads back as its blocks.
 * `first` says that the group starts the document, where line 1 can open frontmatter (C2-B-161).
 */
export function repairGroup(w: Writer, document: DocumentNode, from: number, first: boolean, reported: number): number {
  const memo: PassMemo = []
  dropLinkFallback(w)
  // A bracket left open in a bracketed node's content would consume that node's closer.
  // Collect these independent escapes before the readback instead of discovering one nest per parse.
  const group = document.children.slice(from, groupEnd(w, document.children, from))
  for (const [text, offsets] of simpleSpanForest(group)) {
    const placed = w.escapes.get(text) ?? []
    w.escapes.set(text, [...new Set([...placed, ...offsets])].sort((a, b) => a - b))
  }
  addEscapes(w, [...caretLineEscapes(group)].map(([node]) => [node, 0] as [TextNode, number])
    .filter(([node]) => !(w.escapes.get(node) ?? []).includes(0)))
  addEscapes(w, earlyLoneNoteBrackets(w, group).filter(([node, at]) => !(w.escapes.get(node) ?? []).includes(at)))
  const saved = w.kindRounds ? saveGroup(w, groupEnd(w, document.children, from)) : null
  const end = repairOnce(w, document, from, first, reported, memo)
  if (saved === null || passSettled(w, group, first, reported)) return end
  restoreGroup(w, saved)
  const before = saveGroup(w, saved.end)
  // C2-W-005: where that loses a node, the closer repairs give their kind too, the smallest departure that keeps it.
  w.closerKinds = true
  try {
    const kinds = repairOnce(w, document, from, first, reported, memo)
    if (passSettled(w, group, first, reported)) return kinds
  } finally {
    w.closerKinds = false
  }
  // C2-W-088: where the rounds by kind lose a node, the rounds of the reported openers only give the form.
  restoreGroup(w, before)
  // A restored group holds the maps of its snapshot, so each later restore reads a snapshot of its own.
  const unrepaired = saveGroup(w, saved.end)
  w.kindRounds = false
  try {
    const openers = repairOnce(w, document, from, first, reported, memo)
    if (passSettled(w, group, first, reported)) return openers
  } finally {
    w.kindRounds = true
  }
  // C2-W-125: where every form loses a node, a trial that gives the tree only with a backslash behind it is kept.
  let last = unrepaired
  // The pass by kinds can ask for a trial whose kind escapes then lose the node; the pass after it tests it too.
  w.trialLog = []
  try {
    for (const kinds of [true, false]) {
      restoreGroup(w, last)
      last = saveGroup(w, saved.end)
      w.wholeTrials = true
      w.trialsRetested = false
      w.kindRounds = kinds
      try {
        const trials = repairOnce(w, document, from, first, reported, memo)
        if (passSettled(w, group, first, reported)) return trials
      } finally {
        w.wholeTrials = false
        w.kindRounds = true
      }
    }
  } finally {
    w.trialLog = null
  }
  restoreGroup(w, last)
  w.kindRounds = false
  try {
    return repairOnce(w, document, from, first, reported, memo)
  } finally {
    w.kindRounds = true
  }
}

function repairOnce(w: Writer, document: DocumentNode, from: number, first: boolean, reported: number,
  memo: PassMemo): number {
  const start = w.work.chars
  const end = memoPass(w, memo, 'rounds', () => repairRounds(w, document, from, first, reported))
  w.work.spent += w.work.chars - start
  w.work.limit = Infinity
  return end
}

function repairRounds(w: Writer, document: DocumentNode, from: number, first: boolean, reported: number): PassRun<number> {
  const nodes = document.children
  w.cappedRuns = []
  w.contentKeys.clear()
  const history: RepairHistory = {
    ids: new Map(), end: -1, nodes: [], deep: false, recent: [], seen: new Set(), rounds: 0, written: 0, budget: 0, limited: false,
  }
  w.linkFallback = false
  w.sawLink = false
  const ran = (result: number): PassRun<number> => ({ result, limited: history.limited || exhausted(w), budget: history.budget })
  const chain = createChain()
  // The rounds leave `linkFallback` as they settled, so a later write of the group gives their lines (C2-W-010).
  for (let round = 0; ; round++) {
    const end = groupEnd(w, nodes, from)
    const group = nodes.slice(from, end)
    const before = watchRound(w, chain)
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (w.lines.length === 0) return ran(end)
    takeGroupFacts(history, group, end)
    if (history.deep) {
      refuseDeepGroup(w, group)
      return ran(end)
    }
    if (!nextRound(w, document, group, first, round === 0, reported, history, chain, before)) return ran(end)
  }
}

/** Compares the written group and places what it asks for; false where the rounds end. */
function nextRound(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, initial: boolean,
  reported: number, history: RepairHistory, chain: Chain, before: Snapshot | null): boolean {
  const step = startRound(w)
  // A batch of a chain that a limit stops is taken back, and the rounds go on from where it started.
  if (repeatedRepair(w, group, history)) return !advanceChain(w, chain, history, group, before, step, false)
  const lead = first && !w.blankFirst
  step.written = w.lines.reduce((total, line) => total + line.length + 1, 0)
  step.source = step.written + (lead ? 0 : 1)
  const settled = settle(w, document, group, lead, initial, step)
  if (!advanceChain(w, chain, history, group, before, step, settled)) return true
  if (settled || exhausted(w)) return true
  finishRounds(w, group, first && !w.blankFirst, reported)
  return false
}

/** The tree does not change between rounds, so the depth and nodes of a group are taken once. */
function takeGroupFacts(history: RepairHistory, group: readonly Node[], end: number): void {
  if (history.end === end) return
  history.end = end
  history.deep = beyondSourceDepth(group)
  history.nodes = history.deep ? [] : groupNodes(group)
}

/** The group reads back or asks for no more change: the escapes the rounds placed are cut to those it needs. */
function finishRounds(w: Writer, group: readonly Node[], first: boolean, reported: number): void {
  trimCappedRuns(w, group, first)
  if (w.losses.entries.length === reported) reportUnread(w, group)
  pruneGroupEscapes(w, group, first)
}

/**
 * C2-I-118: the rounds would place the escapes behind a capped opener one per round and stop at the first round that
 * reads back. Those placed at once are kept up to the shortest run, in their order, with which the group reads back.
 */
function trimCappedRuns(w: Writer, group: readonly Node[], first: boolean): void {
  const placed = placedCappedRuns(w)
  w.cappedRuns = []
  if (placed.length === 0 || w.parsed === null || !matchesGroup(w.parsed.children, group)) return
  const written = (keep: number): DocumentNode => {
    dropEscapes(w, placed.slice(keep))
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    return parseChunk(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)
  }
  let parsed = w.parsed
  const readsBack = (keep: number): boolean => {
    const trial = written(keep)
    addEscapes(w, placed.slice(keep))
    if (!matchesGroup(trial.children, group)) return false
    parsed = trial
    return true
  }
  // The rounds stop a few escapes short of the end of the construct at most, so the search starts there and widens.
  let low = 0
  let high = placed.length
  for (let step = 1; low < high && !exhausted(w); step *= 2) {
    const keep = Math.max(low, high - step)
    if (!readsBack(keep)) {
      low = keep + 1
      break
    }
    high = keep
  }
  while (low < high && !exhausted(w)) {
    const middle = (low + high) >> 1
    if (readsBack(middle)) high = middle
    else low = middle + 1
  }
  written(high)
  w.parsed = parsed
}

/** The escapes of `w.cappedRuns` the group still holds: a change of form clears the escapes of the group. */
function placedCappedRuns(w: Pick<Writer, 'cappedRuns' | 'escapes'>): [TextNode, number][] {
  const present = new Map<TextNode, Set<number>>()
  return w.cappedRuns.filter(([node, at]) => {
    let offsets = present.get(node)
    if (offsets === undefined) present.set(node, offsets = new Set(w.escapes.get(node)))
    return offsets.has(at)
  })
}

export function dropEscapes(w: Pick<Writer, 'escapes'>, dropped: readonly [TextNode, number][]): void {
  const byNode = new Map<TextNode, Set<number>>()
  for (const [node, at] of dropped) byNode.set(node, (byNode.get(node) ?? new Set()).add(at))
  for (const [node, offsets] of byNode) w.escapes.set(node, (w.escapes.get(node) ?? []).filter((at) => !offsets.has(at)))
}

/** C2-W-011: a group beyond the parser's nesting limit has no spelling. */
function refuseDeepGroup(w: RepairWriter, group: readonly Node[]): void {
  const host = group[0]
  if (host !== undefined) lose(w, host, null)
}

/**
 * C2-W-011, C2-A-171: a tree beyond the parser's nesting limit has no source that reads back as that tree. The
 * levels are those the reader counts; the children of an include are not written, so they do not count.
 */
export function beyondSourceDepth(group: readonly Node[]): boolean {
  const pending = group.map((node) => ({ node, levels: nodeLevels(node.type, 0, 0) }))
  for (;;) {
    const item = pending.pop()
    if (item === undefined) return false
    if (beyondParserLevels(item.levels)) return true
    if (item.node.type === 'include') continue
    const [blocks, inlines] = item.levels
    forEachSlot(item.node, (children) => {
      for (const node of children) pending.push({ node, levels: nodeLevels(node.type, blocks, inlines) })
    })
  }
}

/**
 * C2-W-002, C2-W-011: the finished group is compared with its blocks once more. A block that the
 * comparison of the rounds let pass and that reads back as another tree is reported as a loss, so
 * no output reads back differently without a report.
 */
export function reportUnread(w: RepairWriter & GroupEquality & Pick<Writer, 'parsed'>, group: readonly Node[]): void {
  const parsed = w.parsed?.children ?? []
  for (let at = 0; at < Math.max(group.length, parsed.length); at++) {
    const block = parsed[at]
    const source = group[at]
    if (block !== undefined && source !== undefined && writerEqual(w, source, block)) continue
    const expected = group[Math.min(at, group.length - 1)]
    if (expected === undefined) return
    loseUnread(w, block === undefined ? expected : unreadNode(w, expected, block), null)
    return
  }
}

/** An unchanged text prefix can absorb the spelling of a missing inline. */
function absorbedInline(w: GroupEquality, children: readonly Node[], at: number,
  parsed: readonly Node[]): Node | undefined {
  const read = parsed[at]
  if (read?.type !== 'text') return
  const texts = leadingTexts(children, at)
  const prefix = joinedValue(texts)
  const next = children[at + texts.length]
  if (!prefix || !next || read.value.length <= prefix.length || !read.value.startsWith(prefix)) return
  if (!texts.every(text => writerEqual(w, text, { ...read, value: text.value }))) return
  const following = parsed[at + 1]
  return following !== undefined && writerEqual(w, next, following) ? undefined : next
}

/** Locate the first differing child or title node of an unread group. */
function unreadNode(w: GroupEquality, expected: Node, actual: Node): Node {
  let node = expected
  let read: Node | undefined = actual
  while (read !== undefined && node.type === read.type) {
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    let next: [Node, Node | undefined] | null = null
    forEachSlot(node, (children, path) => {
      if (next !== null) return
      const readChildren = slots.get(path) ?? []
      for (let at = 0; at < children.length; at++) {
        const child = children[at]
        if (child === undefined) continue
        const candidate = readChildren[at]
        if (candidate === undefined || !writerEqual(w, child, candidate)) {
          const absorbed = absorbedInline(w, children, at, readChildren)
          next = absorbed === undefined ? [child, candidate] : [absorbed, undefined]
          break
        }
      }
    })
    if (next === null) break
    node = next[0]
    read = next[1]
  }
  return node
}

/** C2-B-166: an inline span can put the table opener beyond a text escape. Its closing text pipe can stop the row. */
function escapeTableCloser(w: Pick<Writer, 'escapes'>, check: Check,
  group: readonly Node[], parsed: DocumentNode): boolean {
  // A table can start on a later line of a paragraph, so block-by-block
  // comparison cannot always reach the text pipe that closes its row.
  const paragraph = group.length === 1 && group[0]?.type === 'paragraph' ? group[0] : null
  if (paragraph === null || !parsed.children.some((node) => node.type === 'table') ||
    !paragraph.children.some((node) => 'value' in node && typeof node.value === 'string' &&
      node.value.includes('\n') && node.value.includes(CELL_PIPE))) return false
  const pending: Node[] = [...paragraph.children]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'text') {
      const at = node.value.lastIndexOf(CELL_PIPE)
      if (at >= 0 && !(w.escapes.get(node) ?? []).includes(at)) {
        check.escapes.push([node, at])
        return true
      }
    }
    if ('children' in node) for (const child of node.children) pending.push(child)
  }
  return false
}

/** C2-W-099: test a first paragraph below a blank line before later escape choices are made. */
export function tryFirstBlank(w: Writer, document: DocumentNode, group: readonly Node[], canParse: () => boolean): Check | null {
  if (group[0]?.type !== 'paragraph' || !canParse()) return null
  // C2-B-165: the reader consumes an initial BOM even when the remaining content is still a paragraph.
  if (w.parsed?.children[0]?.type === 'paragraph' && w.lines[0]?.charCodeAt(0) !== 0xfeff) return null
  const parsed = w.parsed
  const below = compareGroup(w, document, group, false, true)
  if (below.readsBack || onlyFieldDifferences(below, group)) {
    w.blankFirst = true
    return below
  }
  w.parsed = parsed
  return null
}

/** A form can restore the container even when a field remains unspellable. */
export function onlyFieldDifferences(check: Check, group: readonly Node[]): boolean {
  return check.losses.length > 0 && check.losses.every(([, field]) => field !== null) &&
    sameStructure(group, check.readback ?? [])
}

export function compareGroup(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean,
  stageB = false, parsedGroup?: DocumentNode, rescueRound = false): Check {
  const source = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  const check = createCheck(w, stageB, rescueRound)
  check.source = source
  check.firstLine = first ? 1 : 2
  check.group = group
  const parsed = withLeadingComments(group, parsedGroup ?? parseChunk(w, source))
  w.parsed = parsed
  check.readback = parsed.children
  roundSources.set(parsed, source)
  if (stageB) check.readsBack = groupEqual(w, group, parsed.children)
  if (check.readsBack) {
    assertCounterGroup(w, group, parsed, first, check)
    return check
  }
  if (escapeTableCloser(w, check, group, parsed)) return check
  withLinkSpellings(w, null, () => {
    compareBlocks(check, group, parsed.children, document)
    escapeOpeners(check, parsed, check.firstLine ?? 1)
    placeOpenedLineEscapes(check)
    dropStandIns(check)
  })
  assertCounterGroup(w, group, parsed, first, check)
  return check
}

/** Test mode: the opener counter's pair decision must equal the tree readback's. */
function assertCounterGroup(w: Writer, group: readonly Node[], parsed: DocumentNode, first: boolean, check: Check): void {
  if (!counterEligible(w, group, parsed, first)) return
  const model = counterPairs(w.lines)
  const actual = treePairs(parsed.children[0]!)
  const expected = treePairs(group[0]!)
  if (model === null || actual === null || expected === null) return
  if (JSON.stringify(model) !== JSON.stringify(actual)) {
    throw new Error(`C2-W-088 counter/tree pair decision mismatch: ${JSON.stringify(w.lines.join('\n'))}`)
  }
  const decision = counterReadsBack(w, group[0]!, w.lines)
  const treeDecision = groupEqual(w, group, parsed.children)
  if (decision !== null && decision !== treeDecision) {
    throw new Error(`C2-W-088 counter/tree readback mismatch: model ${decision}, tree ${treeDecision}, ` +
      `${w.lines.length} lines, ${JSON.stringify(w.lines[0])}`)
  }
  const kinds = counterReportedKinds(w, group[0]!, w.lines)
  if (kinds !== null) {
    const reported = [...new Set([...check.constructs].map(([node, at]) =>
      node.value[at] === OPEN_BRACE ? node.value.slice(at, at + 2) : node.value[at]!))].sort()
    if (JSON.stringify(kinds) !== JSON.stringify(reported)) {
      throw new Error(`C2-W-088 counter/tree reported kinds mismatch: model ${kinds}, tree ${reported}, ` +
        `${w.lines.length} lines, ${JSON.stringify(w.lines[0])}`)
    }
  }
}

function counterEligible(w: Pick<Writer, 'linkKeys' | 'extensions' | 'lines'>, group: readonly Node[], parsed: DocumentNode,
  first: boolean): boolean {
  // The environment is slow to read, so it comes behind the test that most groups fail.
  return first && typeof process !== 'undefined' && process.env.CARVE_COUNTER_CHECK === '1' &&
    group.length === 1 && group[0]?.type === 'paragraph' && parsed.children.length === 1 &&
    parsed.children[0]?.type === 'paragraph' && w.linkKeys.size === 0 && w.extensions.length === 0 &&
    w.lines.every((line) => line.length > 0)
}

/** The last block of `nodes[from..to)` that is no comment, or `list` where all of them are comments. */

function holdsPlainTitle({ plainTitles }: Pick<Writer, 'plainTitles'>, group: readonly Node[]): boolean {
  return plainTitles !== undefined && groupNodes(group).some(node => node.type === 'code_block' && plainTitles.has(node))
}

/** C2-W-146 keeps a round of lint escapes only when the group still reads back. */
export function finishWriterLint(w: Writer, group: readonly Node[], first: boolean, end: number, start?: number): void {
  const checks = lintCandidates(w.lines.join('\n'), group, w.escapes)
  // A non-text child can supply all the marks in a flattened title.
  if (start !== undefined && holdsPlainTitle(w, group)) checks.pairs = checks.text = true
  if (!(checks.pairs || checks.caret || checks.text)) return
  const fits = () => start === undefined || withinRepairBudget(w, start)
  const refuse = () => { if (group[0] !== undefined) refuseRepair(w, group[0]) }
  if (!fits()) return refuse()
  const expected = start !== undefined ? parseChunk(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`).children : group
  runLintRounds(w, group, first, end, { checks, fits, refuse, expected })
}

interface LintPass {
  checks: ReturnType<typeof lintCandidates>
  expected: readonly Node[]
  fits: () => boolean
  refuse: () => void
}

function runLintRounds(w: Writer, group: readonly Node[], first: boolean, end: number, pass: LintPass): void {
  const { fits, refuse, expected, checks } = pass
  let upper = Infinity
  for (let round = 0; round < MAX_PAIR_ROUNDS; round++) {
    const request = lintRound(w, group, first, checks, round, Math.max(1, Math.floor(upper / 2)), fits, expected !== group)
    if (request === undefined) return refuse()
    if (request === null) return
    const { asked, depth, dependent } = request
    const kept = tryLintBatches(w, group, first, end, [asked, dependent], pass)
    if (kept === undefined) return refuse()
    if (kept) {
      upper = upper > depth ? upper - depth : Infinity
      continue
    }
    // A failed batch need not invalidate its first round. Retry shorter
    // prefixes until the committed part is known or the first round fails.
    if (depth === 1) return
    upper = depth
  }
}

/** Write the batches of one round, or restore the group where one of them does not read back or fit the budget. */
function tryLintBatches(w: Writer, group: readonly Node[], first: boolean, end: number, batches: readonly (Asked | null)[],
  pass: LintPass): boolean | undefined {
  const saved = saveGroup(w, end)
  const authored = w.authoredLeaves
  if (authored.size > 0) w.authoredLeaves = new Map(authored)
  for (const batch of batches) {
    const kept = batch === null || tryLintRound(saved, w, group, first, batch, pass)
    if (kept) continue
    restoreGroup(w, saved)
    w.authoredLeaves = authored
    w.work.unsettledLint = true
    return kept
  }
  return true
}

function lintRound(w: Writer, group: readonly Node[], first: boolean, checks: ReturnType<typeof lintCandidates>,
  round: number, limit: number, fits: () => boolean, settled: boolean) {
  if (exhausted(w)) return null
  const { pairs, caret, text, exposed } = checks
  const asked = pairs && !settled ? pairEscapes(group, w.escapes, w.plainTitles) : new Map<TextNode, number[]>()
  if (caret) addMissingCaretEscapes(w, group, asked)
  // Most ordinary pairs settle in one round. Batch the remaining requests
  // when they share a closer, even if the spelling has no text warning.
  const schedule = settled || text || checks.continued || (round > 0 && (exposed || (pairs && asked.size > 0)))
  const batch = schedule ? askForWrittenText(w, group, first, asked, { limit, fits, settled, text }) : { asked, depth: 1, dependent: null }
  if (batch === undefined) return undefined
  dropRestoredRequests(w, group, asked, batch.asked, batch.dependent)
  return asked.size === 0 ? null : batch
}

function tryLintRound(saved: SavedGroup, w: Writer, group: readonly Node[], first: boolean,
  asked: Asked, { checks, expected, fits }: LintPass): boolean | undefined {
  const before = new Map(w.escapes)
  addAsked(w, asked)
  const write = (blocks: readonly Node[]): void => {
    resetLines(w)
    writeBlocks(w, blocks, '', 0, false)
  }
  const equal = (blocks: readonly Node[], read: readonly Node[], crEnds: boolean): boolean => groupEqual(w, blocks, read, crEnds)
  const broken = breaksAlone(w, group, asked, { escapes: before, lines: saved.lines }, { write, equal })
  write(group)
  if (saved.lines.length === w.lines.length && saved.lines.every((line, i) => line === w.lines[i])) return false
  if (!fits()) return undefined
  if (!broken) return readsBack(w, expected, first, checks.text || checks.continued ? checks : null)
  chargeReadback(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)
  return false
}

function askForWrittenText(w: Writer, group: readonly Node[], first: boolean, asked: Asked,
  { limit, fits, settled, text }: { limit: number, fits: () => boolean, settled: boolean, text: boolean }) {
  const recovered = recoveredRead(w, first, text)
  const source = recovered?.source ?? `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  const parsed = recovered?.tree ?? w.parsed
  const reuse = parsed !== null && (recovered !== null || roundSources.get(parsed) === source)
  if (!reuse && !fits()) return undefined
  const tree = reuse ? parsed : parseChunk(w, source)
  return askForText(w, source, tree, group, asked, { limit, settled, trace: recovered?.trace })
}
