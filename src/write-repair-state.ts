// Settle readback repairs and track repeated group attempts.
import { ATTR_EQUALS, BRACKET_CLOSE, BRACKET_OPEN, ESCAPE_MARK, MARK, NOTE_PREFIX, OPEN_BRACE } from './write-tables.ts'
import { treesEqual } from './ast-json.ts'
import { captionOf, childNodes, type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node, type TextNode } from './ast.ts'
import { addFinding } from './diagnostics.ts'
import { writeBlocks } from './write-block-sequence.ts'
import type { RoundStep } from './write-chain.ts'
import {
  type Check, earlyTextNoteClosers, escapeAt, escapeCappedRun, exhausted, extendChains,
  hasNoSpelling,
  openerOffsets,
  parseChunk,
} from './write-check.ts'
import { lineEndCrs, withoutLineEndCrs } from './write-line-end-cr.ts'
import { readLineEnds, withContent } from './write-inline.ts'
import { holdsCaretPair, startsWithCaret } from './write-pending-note.ts'
import { protectedPartners } from './write-bracket-run.ts'
import { contentClosers } from './write-bracket-run.ts'
import { repairLoneClosers } from './write-check-stageb.ts'
import { createCheck } from './write-check-state.ts'
import { escapeReportedKinds, groupTree, isAsked, keepCodeTrial, readsAsLost, spellPendingNotes } from './write-group-shape.ts'
import { addEscapes, applyChanges } from './write-layout-sidecar.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { dropTextBraceRepairs, escapePartnerClosers } from './write-kinds.ts'
import { logTrials, MAX_RETESTED_TRIALS } from './write-passes.ts'
import { leafBlocks } from './write-text-nodes.ts'
import {
  isBracedAnyway, recordedRaw, type PlanWriter, type ReadbackWriter, type RepairChoices, type RepairWriter,
  type Writer,
} from './write-state.ts'
import { groupEqual, readsBack } from './write-plan-readback.ts'
import { compareGroup, dropEscapes, restoreGroup, saveGroup } from './write-repair-group.ts'
import { restoreEarlyState, saveEarlyState, writeGroup } from './write-plan-group.ts'
import { coreReadback } from './write-extension-source.ts'
import { reportMovedText } from './write-moved-text.ts'
import { altForms, altInPlace } from './write-inline-image.ts'
import { nameAltForms } from './write-note-alts.ts'
import type { WriterRun } from './write.ts'

export function settle(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, initial: boolean,
  step: RoundStep | null = null): boolean {
  const check = compareWithLinkFallback(w, document, group, first, initial)
  // C2-W-125 tries to form a missing node separately from the constructs C2-W-088 found in the
  // read-back parse. A lone ineffective trial takes no escape. Multiple trials can work together.
  dropEarlyTrials(check)
  dropTextBraceRepairs(check, group)
  logTrials(w, check.trials)
  let dropped = dropIdleTrial(w, check, group, first)
  dropped = dropIdleLeads(w, group, first, check) || dropped
  deferRepairs(check)
  dropped = dropIdleTrials(w, check, group, first) || dropped
  if (dropped && check.escapes.length + check.forms.length + check.retracted.length === 0) return true
  keepCodeTrial(check)
  dropLineDuplicates(check)
  if (w.kindRounds) escapeReportedKinds(w, check, group)
  extendChains(check)
  extendForms(w, check, group)
  extendClosers(w, check, group)
  escapeCappedRun(check)
  dropEscapesAfterConstruct(w, group, first, check)
  logTrials(w, check.escapes)
  const changes = check.escapes.length + check.forms.length + check.retracted.length
  if (changes === 0 && check.losses.length > 0 && first && !w.blankFirst) {
    // C2-W-005: what only line 1 reads differently is written below one blank line, and the
    // rounds go on there, since that line can still ask for escapes.
    w.blankFirst = compareGroup(w, document, group, false).losses.length === 0
    if (w.blankFirst) return true
  }
  if (step !== null) step.escape = openerOnly(check)
  return applyChanges(w, check)
}

/** The escape of a round that asks for nothing but the escape of one construct's opener (write-chain.ts). */
function openerOnly(check: Check): [TextNode, number] | null {
  if (check.escapes.length !== 1 || check.forms.length + check.retracted.length + check.trials.length > 0 ||
    check.losses.length > 0 || check.misaligned || check.constructs.size !== 1) return null
  const escape = check.escapes[0]!
  return check.constructs.has(escape) ? escape : null
}

/**
 * C2-W-088, C2-W-125 case five: the first round writes the brackets of link text bare. A bare closer there can let a
 * construct form, as the link's closer taking a text `[` below it; where the round reports one, it escapes its kind
 * beside the case backslash (carve#6656) and the rounds go on from the bare text. Where it asks nothing and the bare
 * text reads back, the brackets stay bare. Otherwise, or where the round asks for a change inside a link, the brackets
 * of link text without a partner take their backslash (`linkFallback`) and the round is compared again.
 */
function compareWithLinkFallback(w: Writer, document: DocumentNode, group: readonly Node[], first: boolean, initial: boolean): Check {
  const attempts = initial && w.sawLink && !w.linkFallback ? copyAttempts(w.attempts) : null
  const check = compareGroup(w, document, group, first)
  if (attempts === null) return check
  if (asksNothing(check) && readsBack(w, group, first)) return check
  if (reportsConstruct(check, group) && !caretLinkRepair(check, group)) {
    // C2-W-088: keep every kind from the bare parse. C2-W-125 places link-bracket case backslashes in the next round;
    // they cannot replace the kind report of this one (carve#6802, carve#6656).
    w.linkFallback = true
    return check
  }
  w.attempts = attempts
  w.linkFallback = true
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return compareGroup(w, document, group, first)
}

function asksNothing(check: Check): boolean {
  return check.constructs.size === 0 && check.escapes.length === 0 && check.forms.length === 0 &&
    check.retracted.length === 0 && check.losses.length === 0 && !check.misaligned
}

/**
 * Whether the parse holds a construct the tree does not hold. In a group with a caret pair, case eight can keep a text
 * `^[` bare, so there only a construct on another text `[` counts.
 */
function reportsConstruct(check: Check, group: readonly Node[]): boolean {
  if (check.constructs.size === 0) return false
  if (!group.some((node) => holdsCaretPair(check.w.caretPairs, node))) return true
  for (const [node, at] of check.constructs) if (node.value[at] === BRACKET_OPEN && node.value[at - 1] !== NOTE_PREFIX) return true
  return false
}

/** C2-W-125 case eight places the repair for a text `^[` in its link, not on that opener. */
function caretLinkRepair(check: Check, group: readonly Node[]): boolean {
  if (check.constructs.size === 0 ||
    ![...check.constructs].every(([node, at]) => node.value[at] === BRACKET_OPEN && node.value[at - 1] === NOTE_PREFIX)) return false
  const asked = new Set<Node>()
  for (const [node] of check.escapes) asked.add(node)
  for (const [node] of check.losses) asked.add(node)
  for (const node of check.forms) asked.add(node)
  const pending: [Node, boolean][] = group.map((node) => [node, false])
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const inside = item[1] || item[0].type === 'link'
    if (inside && asked.has(item[0])) return true
    for (const child of childNodes(item[0])) pending.push([child, inside])
  }
  return false
}

export function copyAttempts(attempts: Writer['attempts']): Writer['attempts'] {
  const copy: Writer['attempts'] = new Map()
  for (const [node, attempt] of attempts) copy.set(node, { step: attempt.step, escapes: [...attempt.escapes] })
  return copy
}

/** The rounds start from the bare brackets of link text, so the backslashes an earlier write of them added go. */
export function dropLinkFallback(w: Pick<Writer, 'linkPlaced' | 'escapes'>): void {
  for (const [node, placed] of w.linkPlaced) {
    const current = w.escapes.get(node)
    if (current !== undefined && current.some((at) => placed.has(at))) w.escapes.set(node, current.filter((at) => !placed.has(at)))
  }
  w.linkPlaced.clear()
}

/** A reported construct's opener can settle the tree before repairs beside its marks are needed. */
function dropEscapesAfterConstruct(w: Writer, group: readonly Node[], first: boolean, check: Check): void {
  if (check.constructs.size === 0 || check.escapes.length <= check.constructs.size || check.forms.length > 0 ||
    ![...check.constructs].every(([node, at]) => {
      const pair = node.value?.slice(at, at + 2)
      return pair === OPEN_BRACE + MARK.delete || pair === OPEN_BRACE + MARK.insert
    })) return
  const kept = check.escapes.filter((escape) => check.constructs.has(escape))
  if (kept.length === 0) return
  const savedEscapes = w.escapes
  const savedLines = w.lines
  const savedLead = w.lead
  const savedStarts = new Map(w.starts)
  const candidates = new Map(savedEscapes)
  for (const [node, at] of kept) candidates.set(node, [...(candidates.get(node) ?? []), at].sort((a, b) => a - b))
  const parsed = groupTree(w, group, first, candidates).children
  const equal = groupEqual(w, group, parsed)
  w.escapes = savedEscapes
  w.lines = savedLines
  w.lead = savedLead
  w.starts.clear()
  for (const [key, value] of savedStarts) w.starts.set(key, value)
  if (equal) check.escapes = kept
}

function dropIdleTrial(w: Writer, check: Check, group: readonly Node[], first: boolean): boolean {
  const trial = check.trials.length === 1 ? check.trials[0] : undefined
  if (trial === undefined || isAsked(w, group, first, trial[0], trial[1])) return false
  const [node, at] = trial
  const place = check.escapes.findIndex((escape) => escape[0] === node && escape[1] === at)
  if (place >= 0) check.escapes.splice(place, 1)
  check.marks.get(node)?.delete(at)
  return true
}

/**
 * C2-W-088, C2-W-125: a round whose parse holds a construct the tree does not hold escapes the openers of such
 * constructs and their kinds. The escape of a closer that ended a node early, or that the content took from the text
 * behind it, or lengthens a node, repairs what that construct can cause. It waits for the parse
 * after the construct's escape.
 */
function deferRepairs(check: Check): void {
  if (check.constructs.size === 0) return
  const deferred = (escape: [TextNode, number]): boolean =>
    !check.constructs.has(escape) && (check.closers.has(escape) || check.behind.has(escape) ||
      (check.lengthening.has(escape) && !check.pairedLengthening.has(escape)))
  for (const escape of check.escapes.filter(deferred)) {
    check.escapes.splice(check.escapes.indexOf(escape), 1)
    check.marks.get(escape[0])?.delete(escape[1])
  }
  check.earlyClosers = check.earlyClosers.filter(([, escape]) => check.escapes.includes(escape))
}

/**
 * C2-W-125, C2-W-088: a probe of an outer content asks for the trials of the nodes inside it together, so the test of a
 * lone trial above does not reach them. A content-start trial among several is tested on its own in the group, like a
 * lone one: where it does not change the parse, it is no backslash of the procedure and is taken out.
 */
function dropIdleLeads(w: Writer, group: readonly Node[], first: boolean, check: Check): boolean {
  if (check.trials.length < 2 || check.trials.length > 4 || check.leadTrials.size === 0) return false
  let dropped = false
  for (const trial of check.trials) {
    if (!check.leadTrials.has(trial) || isAsked(w, group, first, trial[0], trial[1])) continue
    const place = check.escapes.indexOf(trial)
    if (place >= 0) check.escapes.splice(place, 1)
    check.marks.get(trial[0])?.delete(trial[1])
    dropped = true
  }
  if (dropped) check.trials = check.trials.filter((trial) => check.escapes.includes(trial))
  return dropped
}

/**
 * C2-W-125: a round can place trials for several nodes of one stretch, where the first one already forms the others
 * (the brace before the tag of `x{#a\_--}` forms the dash behind it). A trial that changes nothing beside the other
 * escapes of the round is no backslash of a case and is taken out. Only where the parse reads no node the tree lacks,
 * as a strong of the tree beside the stretch (carve#6687): a construct it reports gives its kind (C2-W-088), and the
 * rounds after it decide those trials.
 */
function dropIdleTrials(w: Writer, check: Check, group: readonly Node[], first: boolean): boolean {
  if (check.trials.length < 2 || check.trials.length > MAX_RETESTED_TRIALS || !readsNoOtherNode(check.w.parsed, group)) return false
  const placed = w.escapes
  const lines = w.lines
  const lead = w.lead
  const leadSkip = w.leadSkip
  const starts = new Map(w.starts)
  const base = new Map<TextNode, number[]>()
  for (const [node, offsets] of placed) {
    base.set(node, offsets.filter((at) => !check.retracted.some((escape) => escape[0] === node && escape[1] === at)))
  }
  const withEscapes = (escapes: readonly [TextNode, number][]): Map<TextNode, number[]> => {
    const all = new Map(base)
    for (const [node, at] of escapes) all.set(node, [...(all.get(node) ?? []), at].sort((a, b) => a - b))
    return all
  }
  let dropped = false
  // The tree with every escape of the round changes only where a trial is taken out, and then into the tree without it.
  let all = groupTree(w, group, first, withEscapes(check.escapes))
  // The later trial goes first, so the earlier one, which the rounds of C2-W-088 reach first, is kept.
  for (const trial of [...check.trials].reverse()) {
    const without = groupTree(w, group, first, withEscapes(check.escapes.filter((escape) => escape !== trial)))
    if (!treesEqual(all, without)) continue
    all = without
    check.escapes.splice(check.escapes.indexOf(trial), 1)
    check.marks.get(trial[0])?.delete(trial[1])
    check.trials = check.trials.filter((other) => other !== trial)
    dropped = true
  }
  w.escapes = placed
  w.lines = lines
  w.lead = lead
  w.leadSkip = leadSkip
  w.starts.clear()
  for (const [key, value] of starts) w.starts.set(key, value)
  return dropped
}

/**
 * Whether each leaf block of `parsed` holds, beside text and breaks, only inline nodes that equal nodes of the same leaf
 * of the tree, in their order: a node read elsewhere, as a span on another bracket, is a construct the tree lacks.
 */
function readsNoOtherNode(parsed: DocumentNode | null, group: readonly Node[]): boolean {
  if (parsed === null) return false
  const read = leafBlocks(parsed.children)
  const tree = leafBlocks(group)
  if (read.length !== tree.length) return false
  return read.every((leaf, index) => {
    const held = childNodes(tree[index]!)
    let at = 0
    for (const node of childNodes(leaf)) {
      if (node.type === 'text' || isBreak(node)) continue
      while (at < held.length && !treesEqual(held[at]!, node)) at++
      if (at++ === held.length) return false
    }
    return true
  })
}

/** C2-W-125, case eight: the trials of a round that escaped an early note closer read the note it undoes. */
function dropEarlyTrials(check: Check): void {
  if (!check.earlyCloser) return
  for (const trial of check.trials) {
    const place = check.escapes.indexOf(trial)
    if (place >= 0) check.escapes.splice(place, 1)
    check.marks.get(trial[0])?.delete(trial[1])
  }
  check.trials = []
}

/**
 * C2-W-075: a reference whose recorded text did not read back is written from the tree, and so is each reference of
 * the group recorded with the same text, so the rounds do not grow with the number of such references.
 */
function extendForms(w: ReadbackWriter & Pick<Writer, 'forms'>, check: Check, group: readonly Node[]): void {
  const texts = new Set<string>()
  for (const node of check.forms) {
    const raw = recordedReference(w, node)
    if (raw !== undefined) texts.add(raw)
  }
  if (texts.size === 0) return
  const asked = new Set(check.forms)
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const raw = asked.has(node) || (w.forms.get(node) ?? 0) > 0 ? undefined : recordedReference(w, node)
    if (raw !== undefined && texts.has(raw)) {
      check.forms.push(node)
      asked.add(node)
    }
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
}

/**
 * C2-W-093, C2-W-010: a braced emphasis or strong whose content closer took a backslash gives the same backslash to
 * each braced node of the group with the same content, so the rounds do not grow with the number of such nodes.
 */
function extendClosers(w: RepairWriter & Pick<Writer, 'forms' | 'contentKeys'>, check: Check,
  group: readonly Node[]): void {
  if (check.earlyClosers.length === 0) return
  const keys = w.contentKeys
  const asked = new Map<string, [Node, number[], number]>()
  const shapes = new Set<string>()
  for (const [owner, [text, at]] of check.earlyClosers) {
    const path = pathTo(owner, text)
    if (path === null) continue
    asked.set(contentKey(owner, keys), [owner, path, at])
    shapes.add(shapeOf(owner))
  }
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
    const found = writtenBraced(w, node) && shapes.has(shapeOf(node)) ? asked.get(contentKey(node, keys)) : undefined
    const text = found === undefined || found[0] === node ? null : follow(node, found[1])
    if (text !== null && escapeAt(check, text, found![2])) check.closers.add(check.escapes[check.escapes.length - 1]!)
  }
}

function shapeOf(node: Node): string {
  return `${node.type} ${childNodes(node).length}`
}

function writtenBraced(w: RepairWriter & Pick<Writer, 'forms'>, node: Node): boolean {
  return (node.type === 'emphasis' || node.type === 'strong') && (isBracedAnyway(w, node) || (w.forms.get(node) ?? 0) > 0)
}

/** The type and fields of `node` and of everything below it, without positions. */
function contentKey(node: Node, keys: Map<Node, string>): string {
  const known = keys.get(node)
  if (known !== undefined) return known
  const fields: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node)) if (name !== 'pos' && name !== 'children') fields[name] = value
  const children = 'children' in node ? (node.children as Node[]).map((child) => contentKey(child, keys)).join(',') : ''
  const key = `${JSON.stringify(fields)}[${children}]`
  keys.set(node, key)
  return key
}

function pathTo(from: Node, text: TextNode): number[] | null {
  if (from === text) return []
  const children = 'children' in from ? from.children as Node[] : []
  for (let at = 0; at < children.length; at++) {
    const rest = pathTo(children[at]!, text)
    if (rest !== null) return [at, ...rest]
  }
  return null
}

export function follow(from: Node, path: readonly number[]): TextNode | null {
  let node: Node | undefined = from
  for (const at of path) node = node !== undefined && 'children' in node ? (node.children as Node[])[at] : undefined
  return node?.type === 'text' ? node : null
}

function recordedReference(w: ReadbackWriter, node: Node): string | undefined {
  return recordedRaw(w, node)
}

/**
 * C2-W-092, C2-W-152: a line whose opener this round escapes takes no second backslash on that opener, from a
 * C2-W-125 trial or from the column of the block the parse opened there.
 */
function dropLineDuplicates(check: Check): void {
  if (check.lineEscapes.size === 0) return
  const trials = new Set(check.trials)
  for (let place = check.escapes.length - 1; place >= 0; place--) {
    const escape = check.escapes[place]!
    const [node, at] = escape
    const line = check.lineEscapes.get(node)
    if (line === undefined || line.has(at) || !openerOffsets(node.value).includes(at)) continue
    if (trials.has(escape) || check.ownEscapes.get(node)?.has(at) === true) check.escapes.splice(place, 1)
  }
}

function nodeId(ids: Map<Node, number>, node: Node): number {
  const known = ids.get(node)
  if (known !== undefined) return known
  const id = ids.size
  ids.set(node, id)
  return id
}

/** The nodes of `group` and of everything below them, in a fixed order. */
export function groupNodes(group: readonly Node[]): Node[] {
  const nodes: Node[] = []
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    nodes.push(node)
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
  return nodes
}

/**
 * C2-W-133: the repair state of this group, including attempts that can change its next round. A node without
 * escapes, form, attempt or loss adds nothing; the ids keep the records of the others apart.
 */
function repairKey(w: Pick<Writer, 'escapes' | 'forms' | 'attempts' | 'lost' | 'lines' | 'blankFirst' | 'losses'>,
  ids: Map<Node, number>, nodes: readonly Node[]): string {
  let states = ''
  for (const node of nodes) {
    const escapes = node.type === 'text' ? w.escapes.get(node) : undefined
    const form = w.forms.get(node)
    const attempt = w.attempts.get(node)
    const lost = w.lost.has(node)
    if (escapes === undefined && form === undefined && attempt === undefined && !lost) continue
    let tried = ''
    if (attempt !== undefined) for (const [text, at] of attempt.escapes) tried += `${nodeId(ids, text)}.${at},`
    states += `${nodeId(ids, node)}:${escapes?.join(',') ?? '-'}:${form ?? '-'}:${attempt?.step ?? '-'}:${tried}:${lost ? 1 : 0};`
  }
  return `${JSON.stringify([w.lines, w.blankFirst, w.losses.entries.length])}${states}`
}

/** C2-W-133: report a repair loop or exhausted search as a refusal, with the group's path. */
export function refuseRepair(w: Pick<Writer, 'losses'>, node: Node): void {
  addFinding(w.losses, node, {
    code: 'writer-refused', severity: 'warning', channel: 'render-loss',
    message: 'the writer could not complete its repair for this block',
  })
}

export interface RepairHistory {
  ids: Map<Node, number>
  /** The end of the group that `nodes` and `deep` were taken for. */
  end: number
  nodes: Node[]
  deep: boolean
  recent: string[]
  seen: Set<string>
  rounds: number
  /** What the writes of all rounds may reach (C2-W-133). */
  budget: number
  /** Whether a limit of C2-W-133 stopped the rounds. */
  limited: boolean
}
// C2-W-133: the parses of all repairs, their probes included, read at most this many characters per character of
// the document, or the floor for a short one, so the repairs take time linear in the document however many groups
// it has. The floor is above the 20 million characters that the slowest of 20,000 property documents needs (four
// kilobytes of unclosed braced openers past the depth cap).
export const WORK_FACTOR = 1000
export const WORK_FLOOR = 24_000_000

/** C2-W-133: what the repair of the document may charge, less where a retry has a limit of its own. */
export function repairBudget(w: Pick<Writer, 'work'>, size: number): number {
  return Math.min(w.work.cap, Math.max(WORK_FLOOR, Math.max(w.work.source, w.work.written + size) * WORK_FACTOR))
}

/** C2-W-133: count the pending spelling before each additional parse; the size of the group sets the budget. */
export function withinRepairBudget(w: Pick<Writer, 'lines' | 'work'>, start: number, group?: number): boolean {
  const size = sourceSize(w.lines)
  return w.work.spent + w.work.chars - start + size <= repairBudget(w, group ?? size)
}

export function sourceSize(lines: readonly string[]): number {
  let size = 1
  for (const line of lines) size += line.length + 1
  return size
}

/** C2-W-133: stop a repeated repair state or an exhausted repair budget. */
export function repeatedRepair(w: Writer, group: readonly Node[], history: RepairHistory): boolean {
  const chars = w.lines.reduce((total, line) => total + line.length + 1, 0)
  let spent = false
  if (history.rounds === 0) {
    const budget = repairBudget(w, chars)
    const left = budget - w.work.spent
    w.work.limit = w.work.chars + left
    spent = left <= 0
    // The limit of a retry counts from where the retry starts, for the writes as for the parses.
    history.budget = w.work.cap === Infinity ? budget : w.work.rewritten + left
  }
  history.rounds++
  // The writes of the rounds draw on a pool of the same size, so a round whose parse is cached still counts.
  w.work.rewritten += chars
  if (spent || history.rounds > 8192 || w.work.rewritten > history.budget || exhausted(w)) {
    history.limited = true
    const host = group[0]
    if (host !== undefined) refuseRepair(w, host)
    return true
  }
  const key = repairKey(w, history.ids, history.nodes)
  if (history.seen.has(key)) {
    const host = group[0]
    if (host !== undefined) refuseRepair(w, host)
    return true
  }
  history.recent.push(key)
  history.seen.add(key)
  if (history.recent.length > 16) {
    const old = history.recent.shift()
    if (old !== undefined) history.seen.delete(old)
  }
  return false
}

export function resetLines(w: PlanWriter & RepairChoices): void {
  if (w.glued.size > 0) {
    for (const node of w.glued) if (w.forms.get(node) === 1) w.forms.delete(node)
    w.glued.clear()
  }
  w.lines = []
  w.lead = null
  w.bareDotLead = null
  w.prewrittenAttributes = null
  w.openingTerm = null
  w.starts.clear()
  w.authoredStarts.clear()
}

interface Mode extends Pick<Writer, 'attributeShields' | 'noteShields' | 'bareCarets' | 'noteRounds'> {
  /** Whether every caret pair counts for a pending note, not only one that it lets form. */
  anyCaret: boolean
  /** Whether the repair rounds write the group, as they do for a document that lost a node (C2-W-088). */
  rounds: boolean
}

/** What all retries together may charge: a multiple of the first write, or this many characters for a small group. */
const RETRY_FACTOR = 3
const RETRY_FLOOR = 20_000

/**
 * A bracket inside a quoted attribute value is opaque (C2-I-033), and a pending note lets a label keep its caret bare
 * (C2-I-089). An escape placed later can undo either, so the group is first written with every bracket counted. Where
 * that loses something, it is written again by the repair rounds, then without bare carets, then with the quoted
 * brackets left out (C2-W-010).
 */
export function writeShieldedGroup(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const before = w.losses.entries.length
  const end = writeGroupModes(w, run, document, from, first)
  if (!refused(w)) nameAlts(w, first && !w.blankFirst)
  if (run.check && w.losses.entries.length > before && !refused(w)) {
    run.stats.movedLosses = (run.stats.movedLosses ?? 0) +
      reportMovedText(w, document.children.slice(from, end), first && !w.blankFirst, before,
        (node) => coreReadback(node, w), run.compared ?? new Set())
  }
  return end
}

/** C2-W-133: the parses of the alt forms draw on the budget of the repairs. */
function nameAlts(w: Writer, first: boolean): void {
  const start = w.work.chars
  const size = w.lines.reduce((total, line) => total + line.length + 1, 1)
  nameAltForms(w, first, { forms: altForms, inPlace: altInPlace },
    (parses) => w.work.spent + w.work.chars - start + parses * size <= repairBudget(w, size))
  w.work.spent += w.work.chars - start
}

function writeGroupModes(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  const saved = saveEarlyState(w)
  const before = saved.losses.entries
  const spent = w.work.spent
  const end = writeGroup(w, run, document, from, first)
  if (w.losses.entries.length === before || refused(w)) return end
  const group = document.children.slice(from, end)
  const modes = otherModes(w, run, group)
  if (modes.length === 0 || keepsContent(w, group, first, before)) return end
  const allowed = Math.max(RETRY_FLOOR, RETRY_FACTOR * (w.work.spent - spent))
  // C2-W-133: the retries and a last write have to fit, or a refusal would replace the result already here.
  if (!withinRepairBudget(w, w.work.chars - 2 * allowed)) return end
  const cap = w.work.spent + allowed
  const write = (mode: Mode): void => {
    restoreEarlyState(w, saved)
    const { chars, spent: charged } = w.work
    w.attributeShields = mode.attributeShields
    w.noteShields = mode.noteShields
    w.bareCarets = mode.bareCarets
    w.noteRounds = mode.noteRounds
    const { caretPairs } = w
    if (mode.anyCaret) w.caretPairs = null
    writeGroup(w, mode.rounds ? { ...run, path: 'repair' } : run, document, from, first)
    w.attributeShields = FIRST.attributeShields
    w.noteShields = FIRST.noteShields
    w.bareCarets = FIRST.bareCarets
    w.noteRounds = FIRST.noteRounds
    w.caretPairs ??= caretPairs
    // The rounds read some results back without a charge.
    w.work.spent = Math.max(w.work.spent, charged + w.work.chars - chars)
  }
  for (const mode of modes) {
    w.work.cap = cap
    write(mode)
    w.work.cap = Infinity
    if (!refused(w) && (w.losses.entries.length === before || keepsContent(w, group, first, before))) return end
  }
  // Fewer reported losses can hide one, so only a form that keeps the content replaces the first. The last
  // write counts every caret pair, since no form is known to keep one with fewer escapes.
  write({ ...FIRST, anyCaret: true })
  spellPendingNotes(w, document, group, first && !w.blankFirst, end, saved.losses, true)
  return end
}

const FIRST: Mode = { attributeShields: false, noteShields: true, bareCarets: true, noteRounds: false, anyCaret: false, rounds: false }

/** The forms that can differ from the first one for the source written last. */
function otherModes(w: Pick<Writer, 'lines' | 'lostContent'>, run: WriterRun, group: readonly Node[]): Mode[] {
  const source = w.lines.join('\n')
  if (!source.includes(BRACKET_OPEN) && !source.includes(BRACKET_CLOSE)) return []
  const modes: Mode[] = []
  const nodes = groupNodes(group)
  const texts = nodes.filter(node => node.type === 'text')
  const carets = texts.some(node => node.value.includes(NOTE_PREFIX))
  if (carets) modes.push({ ...FIRST, bareCarets: false })
  if (texts.some(node => w.lostContent.has(node)) || (source.includes(OPEN_BRACE) && source.includes(ATTR_EQUALS))) {
    modes.push({ ...FIRST, attributeShields: true })
    if (carets) modes.push({ ...FIRST, attributeShields: true, bareCarets: false }, { ...FIRST, noteShields: false })
  }
  // Late, since the rounds can take all that the retries may charge.
  if (carets && run.path === 'plan' && run.check) modes.push({ ...FIRST, rounds: true })
  // Last, since these rounds keep escapes that the forms above do without.
  if (carets) modes.push({ ...FIRST, bareCarets: false, noteRounds: true })
  if (!nodes.some(startsWithCaret)) return modes
  return [FIRST, ...modes].map((mode): Mode => ({ ...mode, anyCaret: true })).concat(modes)
}

function refused(w: Pick<Writer, 'losses'>): boolean {
  return w.losses.entries.at(-1)?.code === 'writer-refused'
}

const LINE_LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'line', 'definition_term', 'snippet_definition'])

/** C2-W-022: `node` with the lines of its text leaves as `readLineEnds` gives them. */
function withReadEnds(node: Node, lost: Set<Node>): Node {
  const children = childNodes(node)
  const leaf = LINE_LEAVES.has(node.type)
  if (!leaf && isInlineParent(node)) return node
  const read = withContent(node, leaf ? readLineEnds(children, lost) : children.map((child) => withReadEnds(child, lost)))
  const caption = captionOf(node)
  return caption === undefined ? read : { ...read, caption: withReadEnds(caption, lost) } as Node
}

/** C2-A-175: a node without a spelling is lost in every form, so the content it held decides. */
function keepsContent(w: Writer, written: readonly Node[], first: boolean, before: number): boolean {
  const ends = new Set(lineEndCrs(written, new Set()))
  const group = withoutLineEndCrs(w, written.map((node) => withReadEnds(node, ends)))
  if (!w.losses.nodes.slice(before).every(node => node !== null && (ends.has(node) || hasNoSpelling(w, node)))) return false
  const start = w.work.chars
  // Without room for this parse there is none for another write either.
  if (!withinRepairBudget(w, start)) return true
  const lead = first && !w.blankFirst
  const kept = readsAsLost(w, group, parseChunk(w, `${lead ? '' : '\n'}${w.lines.join('\n')}\n`).children)
  w.work.spent += w.work.chars - start
  return kept
}

// A newly reported opener can leave its partner free to end an enclosing label.
export function repairFallbackPartners(w: Writer, group: readonly Node[], reported: readonly [TextNode, number][]): void {
  if (!reported.some(([text, at]) => text.value[at] === BRACKET_OPEN)) return
  if (w.attributeShields) repairShieldedPartners(w, group)
  // An escaped opener leaves its closer to a pending text note. The first write keeps the escapes of an authored form.
  if (!w.bareCarets) {
    const closers = earlyTextNoteClosers(group, w, true)
    dropEscapes(w, openersOfNotes(group, closers))
    addEscapes(w, closers)
  }
}

/** C2-W-125 case eight: the text `^[` openers that `closers` close. The closer takes the backslash, not the opener. */
function openersOfNotes(group: readonly Node[], closers: readonly [TextNode, number][]): [TextNode, number][] {
  const found = new Map<TextNode, Set<number>>()
  for (const [text, at] of closers) found.set(text, (found.get(text) ?? new Set<number>()).add(at))
  const openers: [TextNode, number][] = []
  for (const leaf of closers.length === 0 ? [] : leafBlocks(group)) {
    for (const [text, at, opener] of contentClosers(leaf, () => true, true, null)) {
      if (opener === null || found.get(text)?.has(at) !== true) continue
      if (opener[0].value[opener[1] - 1] === NOTE_PREFIX) openers.push(opener)
    }
  }
  return openers
}

function repairShieldedPartners(w: Writer, group: readonly Node[]): void {
  const partners = createCheck(w)
  escapePartnerClosers(partners, group)
  addEscapes(w, partners.escapes)
  if (partners.escapes.length) dropEscapes(w, protectedPartners(group, w.escapes))
  const exposed = createCheck(w)
  repairLoneClosers(exposed, group)
  addEscapes(w, exposed.escapes)
}

/**
 * Tells whether an escape changes the key of the label in `labels` that holds its text. That of a closer does only where
 * the key holds it bare behind its opener (C2-W-075). A pending note reads the caret of the label bare.
 */
export function labelKeyChanges(w: Pick<Writer, 'noteRounds'>, labels: ReadonlyMap<TextNode, string>):
  (escape: [TextNode, number]) => boolean {
  const paired = new Map<string, boolean>()
  const pairs = (key: string): boolean => {
    const known = paired.get(key) ?? pairsClosers(key)
    paired.set(key, known)
    return known
  }
  return ([text, at]) => {
    const key = labels.get(text)
    if (key === undefined) return false
    const char = text.value[at]
    return char === BRACKET_OPEN || (char === BRACKET_CLOSE && pairs(key)) ||
      (w.noteRounds && at === 0 && char === NOTE_PREFIX)
  }
}

/** Whether `key` holds closers, each bare behind an opener, so that a label can hold them bare. */
function pairsClosers(key: string): boolean {
  let open = 0
  let closers = 0
  for (let at = 0; at < key.length; at++) {
    if (key[at] === ESCAPE_MARK) {
      if (key[++at] === BRACKET_CLOSE) return false
    } else if (key[at] === BRACKET_OPEN) open++
    else if (key[at] === BRACKET_CLOSE) {
      if (--open < 0) return false
      closers++
    }
  }
  return closers > 0
}

/** Rounds that can each expose one more opener of the label before the reference. */
const MAX_NOTE_ROUNDS = 4

/**
 * C2-I-089, C2-W-125 case eight: a collapsed caret label forms only while the text note before it stays pending. The
 * openers a failed fallback reports take their escapes beside a bare `^[`, and each frees a closer that needs one too.
 * True where the group is settled or the parse budget is spent.
 */
export function settlePendingNote(w: Writer, group: readonly Node[], failed: Check, trial: () => Check | null): boolean {
  const labels = collapsedReferenceTexts(group)
  if (![...labels.keys()].some(text => text.value.startsWith(NOTE_PREFIX))) return false
  const saved = saveGroup(w, 0)
  let check = failed
  for (let round = 0; round < MAX_NOTE_ROUNDS; round++) {
    const asked = check.escapes.filter(([text, at]) => !labels.has(text) && !w.escapes.get(text)?.includes(at) &&
      !(text.value[at] === BRACKET_OPEN && text.value[at - 1] === NOTE_PREFIX))
    if (asked.length === 0) break
    addEscapes(w, asked)
    repairFallbackPartners(w, group, asked)
    const next = trial()
    if (next === null || next.readsBack) return true
    check = next
  }
  restoreGroup(w, saved)
  return false
}
