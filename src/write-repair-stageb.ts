// Stage B writer group repair and diagnostic accounting.
import { pushAll } from './arrays.ts'
import {
  ATTR_EQUALS, ATTR_KEY_END, ATTR_QUOTE, BRACKET_OPEN, CODE_MARK, LINE_COMMENT, NOTE_PREFIX, OPEN_BRACE,
} from './write-tables.ts'
import { childNodes, forEachSlot, isBreak, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { escaped as isEscapedAt } from './pair-marks.ts'
import { isBoundarySpace } from './unicode.ts'
import { isKey } from './write-attributes.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { dashRepairs, repairedBracketBelow, repairedLineBelow, repairExposedOwnerClosers } from './write-check-stageb.ts'
import { earlierOpeners, laterClosers } from './write-closer-chain.ts'
import { stageBInitialBlank } from './write-first-blank.ts'
import { createCheck } from './write-check-state.ts'
import { earlyTextNoteClosers, parseChunk, repairBracketContent, repairNestedClosers, type Check } from './write-check.ts'
import { checkLeafLines, onlyUnspelledLost, writeFirst } from './write-group-shape.ts'
import {
  constructKinds, dropTextBraceRepairs, escapeKinds, escapeReportedKinds, type ReportedKinds,
} from './write-kinds.ts'
import { addEscapes, mergeEscapeOffsets, setForm } from './write-layout-sidecar.ts'
import { groupEqual } from './write-plan-readback.ts'
import {
  compareGroup, dropEscapes, finishWriterLint, onlyFieldDifferences, reportUnread, restoreGroup, saveGroup, tryFirstBlank, type SavedGroup,
} from './write-repair-group.ts'
import { signHeadRepairs } from './write-sign-runs.ts'
import { CappedKindRescue, type CappedTrial } from './write-stageb-capped.ts'
import {
  dropLinkFallback, groupNodes, labelKeyChanges, refuseRepair, repairFallbackPartners, resetLines, settlePendingNote,
  withinRepairBudget,
} from './write-repair-state.ts'
import { lose, type LossMark, type RepairWriter, type Writer } from './write-state.ts'
import { attributedTextStructureLoss, nodeSubtree } from './write-structure.ts'
import type { WriterRun } from './write.ts'
/** C2-W-088: one bare comparison, one complete candidate and one reported-opener fallback. */
export function repairGroupStageB(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean,
  group: readonly Node[]): number {
  const end = from + group.length
  const start = w.work.chars
  const lossStart = w.losses.entries.length
  try {
  dropLinkFallback(w)
  w.linkFallback = false
  const unformed = writeFirst(w, document, group, first, start) ?? initialComparison(w, document, group, first, start)
  if (unformed === null) return end
  const lead = first && !w.blankFirst
  const bare = bareWithForms(w, document, group, lead, end, start, unformed)
  if (bare === null) return end
  if (bare.readsBack) {
    finishWriterLint(w, group, lead, end)
    if (bare !== unformed || first !== lead) countRepaired(w, run, start)
    return end
  }
  // C2-W-005: when line one alone changes the block and the bare comparison asks for no
  // escape or alternate form, the candidate starts below one blank line.
  if (lead && stageBInitialBlank(w, bare, group, lossStart)) w.blankFirst = true
  const original = saveGroup(w, end)
  const choices = stageBBareChoices(w, bare, group)
  resetLines(w)
  // The bulk candidate is already being written here. Collect its cap openers now so
  // the fallback can reuse them without writing the entire group once more.
  const capOpeners: [TextNode, number][] = []
  w.capOpeners = capOpeners
  try {
    writeBlocks(w, group, '', 0, false)
  } finally {
    w.capOpeners = null
  }
  if (!stageBWithinBudget(w, group, start)) return end
  const candidateFirst = first && !w.blankFirst
  const verified = compareGroup(w, document, group, candidateFirst, true)
  if (verified.readsBack || lostWrapperOnly(w, group, candidateFirst, lossStart)) {
    finishWriterLint(w, group, candidateFirst, end)
    countRepaired(w, run, start)
    return end
  }
  if (stageBWithinBudget(w, group, start)) {
    stageBFallback(w, document, bare, verified, original, group, first, end, lossStart, choices, start, capOpeners)
  }
  countRepaired(w, run, start)
  return end
  } finally {
    w.work.spent += w.work.chars - start
  }
}

/** C2-A-175: whether the group parsed last reads back but for the nodes that have no spelling, which are reported. */
function lostWrapperOnly(w: Writer, group: readonly Node[], first: boolean, lossStart: number): boolean {
  return w.parsed !== null && w.losses.entries.length > lossStart && onlyUnspelledLost(w, group, first, lossStart, w.parsed)
}

/** C2-W-099: carry the comparison for the selected line position into the remaining rounds. Null when there is none. */
function initialComparison(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, start: number): Check | null {
  if (w.lines.length === 0 || !stageBWithinBudget(w, group, start)) return null
  const bare = compareGroup(w, document, group, first, true)
  if (!first || bare.readsBack) return bare
  return tryFirstBlank(w, document, group, () => stageBWithinBudget(w, group, start)) ?? bare
}

function countRepaired(w: Writer, run: WriterRun, start: number): void {
  run.stats.repaired++
  run.stats.work.push([w.lines.join('\n').length, w.work.chars - start])
}
/**
 * C2-W-069, C2-W-088: the bare text carries the braced forms its own parse asks for, so the kinds come from the
 * parse of that text (carve#7900). A form is kept only where that parse reads back or still reports a kind or a form.
 * Null when refused.
 */
function bareWithForms(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number, start: number,
  bare: Check): Check | null {
  if (bare.readsBack || bare.forms.length === 0) return bare
  const unformed = saveGroup(w, end)
  for (const node of bare.forms) if (!repairedBracketBelow(bare, node) && !repairedLineBelow(bare, node)) setForm(w, node)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return null
  const formed = compareGroup(w, document, group, first, true)
  if (formed.readsBack || formed.constructs.size > 0 || formed.forms.length > 0 || onlyFieldDifferences(formed, group)) return formed
  restoreGroup(w, unformed)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return bare
}
/** C2-W-133 counts every group parse against the one document repair budget. */
export function stageBWithinBudget(w: Pick<Writer, 'lines' | 'work' | 'losses'>, group: readonly Node[], start: number): boolean {
  if (withinRepairBudget(w, start)) return true
  const host = group[0]
  if (host !== undefined) refuseRepair(w, host)
  return false
}
/** Prepare bulk kinds and table repairs from the one bare comparison. */
interface StageBChoices {
  moved: Set<[TextNode, number]>
  repairs: [TextNode, number][]
  reported: [TextNode, number][]
  /** The kinds of the reported openers, read from the bare parse for the kind rescue. */
  kinds: ReportedKinds
}

function stageBBareChoices(w: Writer, bare: Check, group: readonly Node[]): StageBChoices {
  if (bare.constructs.size > 0) dropBehind(bare)
  // A mismatch in an earlier line can ask for a later attribute-shaped line even when the bare parse
  // still holds its brace as text. Such a line reports no kind and needs no repair of its own.
  dropTextBraceRepairs(bare, group)
  // A parse that reads on from a tree node's own opener asks for its repair, not a bulk kind.
  for (const opener of bare.readOn) bare.constructs.delete(opener)
  const reported = [...bare.constructs]
  const kinds = constructKinds(bare, group)
  const caseEight = earlyTextNoteClosers(group, w, true)
  repairBracketContent(bare, group)
  repairNestedClosers(bare, group)
  escapeCommentText(bare, group)
  if (caseEight.length) {
    const labels = collapsedReferenceTexts(group)
    bare.escapes = bare.escapes.filter(([node, at]) => at !== 0 || node.value !== NOTE_PREFIX || !labels.has(node))
  }
  const repairs = bare.escapes.filter((escape) => !bare.constructs.has(escape))
  pushAll(repairs, caseEight)
  const splitNotes = splitTextNoteOpeners(group)
  const moved = new Set([...bare.constructs].filter(([node, at]) =>
    (caseEight.length > 0 || bare.earlyCloser) && node.value[at] === BRACKET_OPEN &&
    (node.value[at - 1] === NOTE_PREFIX || (at === 0 && splitNotes.has(node)))))
  const noKind = new Set([...moved, ...bare.closers,
    ...bare.escapes.filter((escape) => !bare.constructs.has(escape) && !isLineEscape(bare, escape))])
  const bulkFrom = bare.escapes.length
  escapeKinds(bare, group, noKind)
  repairExposedOwnerClosers(bare, group, bulkFrom)
  repairBracketContent(bare, group)
  repairNestedClosers(bare, group)
  const noteTexts = caseEight.length === 0 ? new Set<TextNode>() : textsInsideNotes(group)
  const strayCloser = new Set([...bare.closers].filter((escape) => caseEight.length > 0 && !noteTexts.has(escape[0]) &&
    !caseEight.some(([node, at]) => escape[0] === node && escape[1] === at)))
  bare.escapes = bare.escapes.filter((escape) => !moved.has(escape) && !strayCloser.has(escape))
  pushAll(bare.escapes, caseEight)
  dropCaseEightCaret(w)
  addEscapes(w, bare.escapes)
  for (const node of bare.forms) if (!repairedBracketBelow(bare, node) && !repairedLineBelow(bare, node)) setForm(w, node)
  return { moved, repairs, reported, kinds }
}

/** C2-W-088: a block opener at the start of a line reports its line kind. */
function isLineEscape(check: Check, [node, at]: [TextNode, number]): boolean {
  return check.lineEscapes.get(node)?.has(at) === true
}

/**
 * Escapes behind a node give way to a reported kind that opens inside that node, whose bulk escape repairs it
 * (carve#7701); a kind reported elsewhere, such as a line kind on another line, leaves the node missing, so its
 * case-six escape stays (carve-js#6456). A backtick behind a reported backtick opener keeps its escape too
 * (C2-W-088, C2-W-125).
 */
function dropBehind(check: Check): void {
  const ticks = [...check.constructs].some(([node, at]) => node.value[at] === CODE_MARK)
  const reportedIn = new Set([...check.constructs].map(([node]) => node))
  check.escapes = check.escapes.filter((escape) => {
    const [node, at] = escape
    const owner = check.behind.get(escape)
    if (owner === undefined || (ticks && node.value[at] === CODE_MARK) || !holdsText(owner, reportedIn)) return true
    check.marks.get(node)?.delete(at)
    return false
  })
}

/** True when `root` is one of `texts` or holds one. */
function holdsText(root: Node, texts: ReadonlySet<TextNode>): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text' && texts.has(node)) return true
    pushAll(pending, childNodes(node))
  }
  return false
}

/** A line comment can erase its containing link before the comparison reaches its text opener. */
function escapeCommentText(check: Check, group: readonly Node[]): void {
  if (!check.source?.includes(LINE_COMMENT)) return
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const value = node.value
    for (let at = value.indexOf(LINE_COMMENT); at >= 0; at = value.indexOf(LINE_COMMENT, at + LINE_COMMENT.length)) {
      if (at > 0 && isBoundarySpace(value.charCodeAt(at - 1)) && !isEscapedAt(value, at)) check.escapes.push([node, at])
    }
  }
}

/** Literal note content can need its own closer repair beside a text-note case-eight repair. */
function textsInsideNotes(group: readonly Node[]): Set<TextNode> {
  const texts = new Set<TextNode>()
  const pending = group.map((node) => ({ node, inside: false }))
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (item.node.type === 'text') {
      if (item.inside) texts.add(item.node)
      continue
    }
    for (const child of childNodes(item.node)) pending.push({ node: child, inside: item.inside || item.node.type === 'inline_footnote' })
  }
  return texts
}

/** A text note opener can straddle two adjacent text nodes of a supplied tree. */
function splitTextNoteOpeners(roots: readonly Node[]): Set<TextNode> {
  const found = new Set<TextNode>()
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    for (let at = 1; at < children.length; at++) {
      const before = children[at - 1], after = children[at]
      if (before?.type === 'text' && before.value.endsWith(NOTE_PREFIX) &&
        after?.type === 'text' && after.value.startsWith(BRACKET_OPEN)) found.add(after)
    }
    pushAll(pending, children)
  }
  return found
}

// A verification parse reports fresh tuples for the same opener. Its
// earlier case-eight choice still applies at the same text offset.
function fallbackOpeners(w: Pick<Writer, 'bareCarets'>, choices: StageBChoices, verified: Check): [TextNode, number][] {
  if (!w.bareCarets) return [...choices.reported.filter(escape => !choices.moved.has(escape)), ...verified.constructs]
  const moved = new Map<TextNode, Set<number>>()
  for (const [node, at] of choices.moved) {
    if (!moved.has(node)) moved.set(node, new Set())
    moved.get(node)?.add(at)
  }
  return [...choices.reported, ...verified.constructs].filter(([node, at]) => !moved.get(node)?.has(at))
}

/** Keep only reported openers when the complete candidate did not read back. */
function stageBFallback(w: Writer, document: DocumentNode, bare: Check, verified: Check, original: SavedGroup, group: readonly Node[],
  first: boolean, end: number, lossStart: number, choices: StageBChoices, start: number,
  capOpeners: readonly [TextNode, number][]): void {
  const capRuns = depthCapRuns(group)
  dropTextBraceRepairs(verified, group)
  const verifiedKinds = constructKinds(verified, group)
  const bulk = saveGroup(w, end)
  restoreGroup(w, original)
  dropCaseEightCaret(w)
  const reported = fallbackOpeners(w, choices, verified)
  const labelTexts = collapsedReferenceTexts(group)
  const verifiedRepairs = verified.escapes.filter((escape) => !verified.constructs.has(escape) && !labelTexts.has(escape[0]))
  const changesKey = labelKeyChanges(w, labelTexts)
  addEscapes(w, [...reported, ...choices.repairs, ...verifiedRepairs].filter((escape) => !changesKey(escape)))
  repairFallbackPartners(w, group, reported)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  const fallback = compareGroup(w, document, group, first && !w.blankFirst, true, w.parsed)
  if (fallback.readsBack) {
    finishWriterLint(w, group, first && !w.blankFirst, end)
    return
  }
  if (lostWrapperOnly(w, group, first, lossStart)) return
  if (w.noteRounds && settlePendingNote(w, group, fallback, () => stageBTrial(w, document, group, first, end, start))) return
  dropTextBraceRepairs(fallback, group)
  const fallbackKinds = constructKinds(fallback, group)
  if (stageBQuoteRescue(w, group, first, end, start, fallback)) return
  if ((capRuns.size > 0 || capOpeners.length > 0) &&
    stageBDepthCapRescue(w, group, first, end, start, bulk, capRuns, capOpeners)) return
  const rescue: KindRescue = {
    host: group[0], document, bulk,
    reported: [...choices.reported, ...verified.constructs, ...fallback.constructs],
    kinds: [choices.kinds, verifiedKinds, fallbackKinds],
    repairs: [...verifiedRepairs, ...dashRepairs(groupNodes(group)),
      ...fallback.escapes.filter((escape) => !fallback.constructs.has(escape))],
    forms: [...new Set([...verified.forms, ...fallback.forms])],
    heads: signHeadRepairs(w.work, groupNodes(group)),
  }
  if (!stageBKindRescueNowOrLater(w, group, first, end, start, rescue)) reportStageBLosses(w, group, bare, verified, lossStart)
}

/**
 * A form that reads back keeps its bytes (carve#7872): where the authored-block fallback can still take the group,
 * the kind rescue waits until that fallback has failed. True when the group is settled here.
 */
function stageBKindRescueNowOrLater(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  rescue: KindRescue): boolean {
  if (w.authored === null && w.facts === null) return stageBKindRescue(w, group, first, end, start, rescue) !== 'failed'
  if (!emptyRescue(rescue)) deferredKindRescues.set(w, rescue)
  return false
}

/** What the kind rescue of C2-W-088 starts from: the bulk candidate and what the failed parses reported or asked for. */
interface KindRescue {
  host: Node | undefined
  document: DocumentNode
  bulk: SavedGroup
  /** The reported openers, whose kinds are escaped everywhere in their leaf block. */
  reported: readonly [TextNode, number][]
  /** Their kinds, each read from the parse that reported it, so a braced comment keeps its mark. */
  kinds: readonly ReportedKinds[]
  /** The C2-W-125 repairs the failed verify and fallback parses asked for (carve#7876). */
  repairs: readonly [TextNode, number][]
  /** The braced forms (C2-W-069, C2-W-070) those parses asked for (carve#7876). */
  forms: readonly Node[]
  /** The backslashes before the signs that a run of text joins, which no parse reports. */
  heads: readonly [TextNode, number][]
}

const deferredKindRescues = new WeakMap<Writer, KindRescue>()

function emptyRescue(rescue: KindRescue): boolean {
  return rescue.reported.length === 0 && rescue.repairs.length === 0 && rescue.forms.length === 0 && rescue.heads.length === 0
}

export function dropKindRescue(w: Writer): void {
  deferredKindRescues.delete(w)
}

/**
 * C2-W-088: the deferred kind rescue of a group whose authored-block fallback did not read back either. Where a sign
 * needs a backslash that no parse reports, `beforeAuthored` leaves the group to its authored source first (CC-8484).
 */
export function deferredKindRescue(w: Writer, group: readonly Node[], first: boolean, beforeAuthored = false): boolean {
  const rescue = deferredKindRescues.get(w)
  if (beforeAuthored && rescue !== undefined && rescue.heads.length > 0) return false
  deferredKindRescues.delete(w)
  if (rescue === undefined || rescue.host === undefined || rescue.host !== group[0]) return false
  return stageBKindRescue(w, group, first, rescue.bulk.end, w.work.chars, rescue) === 'kept'
}

/** Restore a snapshot through a copy, so a rescue that adds escapes leaves the snapshot intact. */
function restoreCopy(w: Writer, saved: SavedGroup): void {
  restoreGroup(w, saved)
  restoreGroup(w, saveGroup(w, saved.end))
}

/**
 * C2-W-088: the bulk candidate plus every potential opener of every kind the bare, verify or fallback parse
 * reported (carve#7872), with the repairs and braced forms those parses asked for. Each failed parse adds what it
 * asks for, until the candidate reads back or a round asks for nothing new (carve#7876).
 */
function stageBKindRescue(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  rescue: KindRescue): 'kept' | 'refused' | 'failed' {
  if (emptyRescue(rescue)) return 'failed'
  const saved = saveGroup(w, end)
  // A deferred rescue runs after the losses were reported; the caller takes them back only when it reads back.
  restoreCopy(w, { ...rescue.bulk, losses: saved.losses })
  const kinds = createCheck(w, true)
  kinds.escapes = [...new Set(rescue.reported)]
  escapeReportedKinds(kinds, rescue.kinds)
  addEscapes(w, [...kinds.escapes, ...rescue.repairs, ...rescue.heads])
  for (const node of rescue.forms) setForm(w, node)
  const lead = first && !w.blankFirst
  const capped = new CappedKindRescue(w, group, {
    save: () => saveGroup(w, end), restore: (saved) => { restoreGroup(w, saved) },
    add: (escapes) => addEscapes(w, escapes), drop: (escapes) => dropEscapes(w, escapes),
    trial: () => cappedKindTrial(w, rescue.document, group, lead, start),
    addRequested: (failed) => addRequested(w, group, failed),
  })
  for (;;) {
    const result = kindRescueRound(w, rescue, group, lead, end, start, capped)
    if (result === 'next') continue
    if (result !== 'failed') return result
    break
  }
  restoreGroup(w, saved)
  return 'failed'
}

/** Write and compare the group; null where the parse budget is spent. */
function stageBTrial(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, end: number,
  start: number): Check | null {
  const lead = first && !w.blankFirst
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return null
  const check = compareGroup(w, document, group, lead, true)
  if (check.readsBack) finishWriterLint(w, group, lead, end)
  return check
}

/** Probe one candidate with Stage B's parse budget and comparison. */
function cappedKindTrial(w: Writer, document: DocumentNode, group: readonly Node[], lead: boolean,
  start: number): CappedTrial | null {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return null
  const parsed = parseChunk(w, `${lead ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, parsed.children)) {
    w.parsed = parsed
    return { readsBack: true }
  }
  return { readsBack: false, failed: compareGroup(w, document, group, lead, true, parsed, true) }
}

/** One ordinary round, or a proven jump over capped-opener rounds. */
function kindRescueRound(w: Writer, rescue: KindRescue, group: readonly Node[], lead: boolean, end: number,
  start: number, capped: CappedKindRescue): 'kept' | 'refused' | 'failed' | 'next' {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return 'refused'
  w.parsed = parseChunk(w, `${lead ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishWriterLint(w, group, lead, end)
    return 'kept'
  }
  const failed = compareGroup(w, rescue.document, group, lead, true, w.parsed, true)
  const jumped = capped.ahead(failed)
  if (jumped === 'refused') return 'refused'
  if (jumped === 'kept') {
    finishWriterLint(w, group, lead, end)
    return 'kept'
  }
  if (jumped === 'moved' || addRequested(w, group, failed)) return 'next'
  return 'failed'
}

/**
 * Add the repairs, forms and kinds a failed rescue parse asks for; false where it asks for nothing the candidate
 * lacks. A kind it reports newly is escaped at every potential opener of its leaf block, as in the first round.
 */
export function addRequested(w: Writer, group: readonly Node[], failed: Check): boolean {
  dropTextBraceRepairs(failed, group)
  const kinds = createCheck(w, true)
  kinds.escapes = [...failed.constructs]
  escapeReportedKinds(kinds, [constructKinds(failed, group)])
  const repairs = failed.escapes.filter((escape) => !failed.constructs.has(escape))
  const chains = [...laterClosers(failed, w.parsed, group), ...earlierOpeners(failed)]
  const escapes = [...kinds.escapes, ...repairs, ...chains].filter((escape) => !holdsEscape(w, escape))
  const forms = failed.forms.filter((node) => !w.forms.has(node))
  addEscapes(w, escapes)
  for (const node of new Set(forms)) setForm(w, node)
  return escapes.length > 0 || forms.length > 0
}

function holdsEscape(w: Writer, [text, at]: [TextNode, number]): boolean {
  return w.escapes.get(text)?.includes(at) === true
}

/** One bounded candidate for a quoted attribute opener or an opener exposed by the fallback. */
function stageBQuoteRescue(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  fallback: Check): boolean {
  if (!w.lines.some((line) => line.includes(ATTR_QUOTE))) return false
  const quoted = quotedAttributeOpeners(group)
  if (!quoted.found) return false
  const added = [...fallback.constructs, ...quoted.escapes]
  if (added.length === 0) return false
  const saved = saveGroup(w, end)
  addEscapes(w, added)
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return true
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishWriterLint(w, group, first && !w.blankFirst, end)
    return true
  }
  restoreGroup(w, saved)
  return false
}

/** Find quote offsets in apparent attribute values with a literal brace opener in one text scan. */
function quotedAttributeOpeners(group: readonly Node[]): { found: boolean; escapes: [TextNode, number][] } {
  const escapes: [TextNode, number][] = []
  let found = false
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const result = quotedOpenersInText(node)
    if (result.found) found = true
    pushAll(escapes, result.escapes)
  }
  return { found, escapes }
}

function quotedOpenersInText(node: TextNode): { found: boolean; escapes: [TextNode, number][] } {
  const escapes: [TextNode, number][] = []
  let found = false
  const value = node.value
  for (let at = value.indexOf(OPEN_BRACE); at >= 0; at = value.indexOf(OPEN_BRACE, at + 1)) {
    const quote = quoteBeforeValueBrace(value, at)
    if (quote === null) continue
    found = true
    if (quote.brace) escapes.push([node, quote.at])
  }
  return { found, escapes }
}

/** Each scan stops at the next brace or quote, so brace-run work stays linear. */
function quoteBeforeValueBrace(value: string, brace: number): { at: number; brace: boolean } | null {
  let at = brace + 1
  const keyStart = at
  while (at < value.length && !ATTR_KEY_END.includes(value[at] ?? '')) at++
  if (!isKey(value.slice(keyStart, at))) return null
  while (value[at] === ' ' || value[at] === '\t') at++
  if (value[at] !== ATTR_EQUALS) return null
  at++
  while (value[at] === ' ' || value[at] === '\t') at++
  if (value[at] !== ATTR_QUOTE) return null
  const quote = at++
  while (at < value.length && value[at] !== ATTR_QUOTE && value[at] !== OPEN_BRACE) at++
  return { at: quote, brace: value[at] === OPEN_BRACE }
}

/**
 * C2-W-088: one more candidate for the text the reader cuts at C2-I-118: literal bracket runs, and the text openers
 * still open where a bracket of the tree would be read at the cap, most recent first.
 */
function stageBDepthCapRescue(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  bulk: SavedGroup, capRuns: ReadonlyMap<TextNode, readonly number[]>,
  bulkOpeners: readonly [TextNode, number][]): boolean {
  const saved = saveGroup(w, end)
  restoreCopy(w, bulk)
  const runs = addDepthCapRunEscapes(w, capRuns)
  let found = bulkOpeners
  if (runs) {
    // Escaping a literal run changes the candidate, so its openers need a fresh probe.
    resetLines(w)
    const changed: [TextNode, number][] = []
    w.capOpeners = changed
    try {
      writeBlocks(w, group, '', 0, false)
    } finally {
      w.capOpeners = null
    }
    found = changed
  }
  const openers = found.filter((escape) => !holdsEscape(w, escape))
  // A probe that finds nothing leaves the budget check to the kind rescue behind it.
  if (!runs && openers.length === 0) {
    restoreGroup(w, saved)
    return false
  }
  if (!stageBWithinBudget(w, group, start)) return true
  addEscapes(w, openers)
  if (openers.length > 0) {
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (!stageBWithinBudget(w, group, start)) return true
  }
  w.parsed = parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (groupEqual(w, group, w.parsed.children)) {
    finishWriterLint(w, group, first && !w.blankFirst, end)
    return true
  }
  restoreGroup(w, saved)
  return false
}

/** Scan each text value once for runs that cross the inline cap. */
function depthCapRuns(group: readonly Node[]): Map<TextNode, number[]> {
  const runs = new Map<TextNode, number[]>()
  for (const node of groupNodes(group)) {
    if (node.type !== 'text') continue
    const offsets = depthCapRunOffsets(node.value)
    if (offsets.length > 0) runs.set(node, offsets)
  }
  return runs
}

/** Merge the new and existing offsets in their source order. */
function addDepthCapRunEscapes(w: Pick<Writer, 'escapes'>, capRuns: ReadonlyMap<TextNode, readonly number[]>): boolean {
  let changed = false
  for (const [node, offsets] of capRuns) {
    const old = w.escapes.get(node) ?? []
    const merged = mergeEscapeOffsets(old, offsets)
    if (merged.length === old.length) continue
    w.escapes.set(node, merged)
    changed = true
  }
  return changed
}

/** The brackets after the first DEPTH_CAP marks of each unbroken run. */
function depthCapRunOffsets(value: string): number[] {
  const offsets: number[] = []
  for (let at = 0; at < value.length;) {
    if (value[at] !== BRACKET_OPEN) { at++; continue }
    const start = at
    while (value[at] === BRACKET_OPEN) at++
    for (let extra = start + DEPTH_CAP; extra < at; extra++) offsets.push(extra)
  }
  return offsets
}

/** Use the final parse to report every inline sibling that collapsed into text. */
export function reportStageBLosses(w: Writer, group: readonly Node[], bare: Check, verified: Check, lossStart: number): void {
  checkLeafLines(w, group, w.parsed?.children ?? [])
  const survivingBreaks = firstOfRepeatedBreaks(group)
  reportCollapsedInlines(w, group, w.parsed?.children ?? [], survivingBreaks)
  const proposed = (verified.losses.length > 0 ? verified.losses : bare.losses)
    .filter(([node]) => !survivingBreaks.has(node))
  const lossCount = reportStageBFields(w, group, proposed)
  reportBacktickLosses(w, group, w.parsed?.children ?? [])
  if (lossCount === 0 && w.losses.entries.length === lossStart) reportUnread(w, group)
}

/** Keep independent fields when a changed inline needs a structural diagnostic. */
function reportStageBFields(w: Writer, group: readonly Node[], proposed: readonly [Node, string | null][]): number {
  const changed = attributedTextStructureLoss(group, w.parsed?.children ?? [], proposed)
  const losses = narrowStageBLosses(w, group, proposed)
  const affected = changed === null || changed.inserted ? null : nodeSubtree(changed.node)
  for (const [node, field] of losses) if (affected?.has(node) !== true) lose(w, node, field)
  if (changed !== null && !w.lost.has(changed.node)) lose(w, changed.node, null)
  return losses.length
}

/** A joined backtick run can absorb several code, math and raw siblings in one parse. */
function reportBacktickLosses(w: RepairWriter, expected: readonly Node[], actual: readonly Node[]): void {
  const pending: [Node, Node][] = []
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const tree = expected[at]
    const read = actual[at]
    if (tree !== undefined && read !== undefined) pending.push([tree, read])
  }
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [tree, read] = pair
    if (tree.type !== read.type) continue
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    forEachSlot(tree, (children, path) => {
      const readChildren = slots.get(path) ?? []
      reportBacktickSlot(w, children, readChildren)
      for (let at = 0; at < Math.min(children.length, readChildren.length); at++) {
        const tree = children[at]
        const read = readChildren[at]
        if (tree !== undefined && read !== undefined) pending.push([tree, read])
      }
    })
  }
}

/** A joined run may skip spans before a later span of the same kind survives. */
function reportBacktickSlot(w: RepairWriter, expected: readonly Node[], actual: readonly Node[]): void {
  const spans = expected.filter(isBacktickSpan)
  if (spans.length < 2) return
  let at = 0
  for (const read of actual.filter(isBacktickSpan)) {
    let match = at
    while (match < spans.length && spans[match]?.type !== read.type) match++
    if (match === spans.length) continue
    for (; at < match; at++) {
      const span = spans[at]
      if (span !== undefined && !w.lost.has(span)) lose(w, span, null)
    }
    at++
  }
}

type BacktickSpan = Extract<Node, { type: 'code' | 'math' | 'raw_inline' | 'literal_inline' }>

function isBacktickSpan(node: Node): node is BacktickSpan {
  return (node.type === 'code' || node.type === 'math' || node.type === 'raw_inline' || node.type === 'literal_inline') &&
    'value' in node && typeof node.value === 'string'
}

/** A child loss is reported at that child rather than at its wrapper. */
function narrowStageBLosses(w: Pick<Writer, 'lost'>,
  group: readonly Node[], losses: readonly [Node, string | null][]): [Node, string | null][] {
  const parents = new Map<Node, Node>()
  // The comparison uses the document as the owner of the group (C2-W-124).
  const root = losses.find(([node]) => node.type === 'document')?.[0]
  if (root !== undefined) for (const block of group) parents.set(block, root)
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const child of childNodes(node)) {
      parents.set(child, node)
      pending.push(child)
    }
  }
  const wrappers = new Set<Node>()
  for (const node of [...losses.map(([item]) => item), ...w.lost]) {
    for (let parent = parents.get(node); parent !== undefined; parent = parents.get(parent)) wrappers.add(parent)
  }
  return losses.filter(([node, field]) => field !== null || !wrappers.has(node))
}

/** An earlier break of a consecutive run keeps its line; only the later breaks vanish on readback. */
function firstOfRepeatedBreaks(group: readonly Node[]): Set<Node> {
  const found = new Set<Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    forEachSlot(node, (children) => {
      for (let at = 0; at + 1 < children.length; at++) {
        if (isBreak(children[at]) && isBreak(children[at + 1]) && (at === 0 || !isBreak(children[at - 1]))) {
          const child = children[at]
          if (child !== undefined) found.add(child)
        }
      }
      pushAll(pending, children)
    })
  }
  return found
}

/** A final parse that turns several inline siblings into one text node loses each structured sibling. */
function reportCollapsedInlines(w: RepairWriter, expected: readonly Node[], actual: readonly Node[],
  survivingBreaks: ReadonlySet<Node>): void {
  const pending: [Node, Node][] = []
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const tree = expected[at]
    const read = actual[at]
    if (tree !== undefined && read !== undefined) pending.push([tree, read])
  }
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [tree, read] = pair
    if (tree.type !== read.type) continue
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    forEachSlot(tree, (children, path) => {
      const readChildren = slots.get(path) ?? []
      if (children.length > 1 && readChildren.length === 1 && readChildren[0]?.type === 'text') {
        reportCollapsedSlot(w, tree, children, survivingBreaks)
      } else {
        for (let at = 0; at < Math.min(children.length, readChildren.length); at++) {
          const tree = children[at]
          const read = readChildren[at]
          if (tree !== undefined && read !== undefined) pending.push([tree, read])
        }
      }
    })
  }
}

/** A single parsed text can hide nodes or incompatible fields of adjacent text. */
function reportCollapsedSlot(w: RepairWriter, owner: Node,
  children: readonly Node[], survivingBreaks: ReadonlySet<Node>): void {
  if (children.every((child) => child.type === 'text') && children.some(hasTextFields)) {
    const leading = children[0]
    if (leading?.type === 'text' && leading.value.length > 0 && leading.value.trim() === '' &&
      children.slice(1).some(hasTextFields)) {
      lose(w, leading, 'value')
      for (const child of children.slice(1)) if (hasTextFields(child)) lose(w, child, '')
      return
    }
    lose(w, owner, null)
    return
  }
  const collapsed = children.filter((child) => child.type !== 'text' && !survivingBreaks.has(child))
  if (collapsed.length <= 1 && collapsed[0]?.type !== 'comment') return
  for (const child of collapsed) lose(w, child, null)
}

/** Adjacent text with incompatible fields coalesces to one node on readback. */
function hasTextFields(node: Node): boolean {
  return node.type === 'text' && Object.keys(node).some((key) =>
    key !== 'type' && key !== 'value' && key !== 'pos' && key !== 'segments')
}

/** Case eight moves the escape from a link's leading caret to the early closer of the text note. */
function dropCaseEightCaret(w: Pick<Writer, 'caseEightLinks' | 'escapes'>): void {
  for (const link of w.caseEightLinks) {
    if (link.type !== 'link') continue
    const text = link.children[0]
    if (text?.type !== 'text') continue
    const placed = w.escapes.get(text)
    if (placed?.includes(0)) w.escapes.set(text, placed.filter((at) => at !== 0))
  }
}

// Compare lint rounds against the representable tree and charge those reparses to the document budget.
export function finishSettledLint(w: Writer, group: readonly Node[], first: boolean, end: number, mark: LossMark): void {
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
