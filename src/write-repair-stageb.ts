// Stage B writer group repair and diagnostic accounting.
import { treeKey } from './ast-json.ts'
import { pushAll } from './arrays.ts'
import {
  BRACKET_OPEN, CODE_MARK, LINE_COMMENT, NOTE_PREFIX,
} from './write-tables.ts'
import {
  childNodes, forEachSlot, inlineTitleOf, isBlockParent, isBreak, isInlineParent, type DocumentNode, type Node, type TextNode,
} from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { repairedBracketBelow, repairedLineBelow, repairExposedOwnerClosers } from './write-check-stageb.ts'
import { escapeCaretLabels } from './write-check-brackets.ts'
import { withReadBlocks } from './write-check-cr-lines.ts'
import { type PairedBacktick, pairedBackticks } from './write-cell-backticks.ts'
import { commentOpeners } from './write-comment-openers.ts'
import { earlierOpeners, laterClosers } from './write-closer-chain.ts'
import { stageBInitialBlank } from './write-first-blank.ts'
import { changes, createCheck } from './write-check-state.ts'
import {
  CACHED_SOURCE, chargeReadback, earlyTextNoteClosers, parseChunk, repairBracketContent, repairNestedClosers, type Check,
} from './write-check.ts'
import { checkLeafLines, lostWrapperOnly, writeFirst } from './write-group-shape.ts'
import { constructKinds, dropTextBraceRepairs, escapeKinds, escapeReportedKinds, type ReportedKinds } from './write-kinds.ts'
import { addEscapes, setForm } from './write-layout-sidecar.ts'
import { hasLineEndCrs } from './write-line-end-cr.ts'
import { groupEqual, roundSources } from './write-plan-readback.ts'
import {
  compareGroup, finishWriterLint, onlyFieldDifferences, reportUnread, restoreGroup, saveGroup, tryFirstBlank, type SavedGroup,
} from './write-repair-group.ts'
import { dropCaseEightCaret, settleNoteForm } from './write-note-form.ts'
import { leafBlocks } from './write-text-nodes.ts'
import {
  dropLinkFallback, groupNodes, labelKeyChanges, refuseRepair, repairFallbackPartners, resetLines, settlePendingNote,
  sourceSize, withinRepairBudget,
} from './write-repair-state.ts'
import { lose, loseUnread, type LossMark, type RepairWriter, type Writer } from './write-state.ts'
import { BARE_CARETS } from './write-switches.ts'
import { attributedTextStructureLoss, nodeSubtree } from './write-structure.ts'
import { fragmentLines } from './write-table.ts'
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
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return end
  const candidateFirst = first && !w.blankFirst
  const verified = compareGroup(w, document, group, candidateFirst, true)
  if (verified.readsBack || lostWrapperOnly(w, group, candidateFirst, lossStart)) {
    finishWriterLint(w, group, candidateFirst, end)
    countRepaired(w, run, start)
    return end
  }
  if (stageBWithinBudget(w, group, start)) {
    stageBFallback(w, document, bare, verified, original, group, first, end, lossStart, choices, start)
  }
  countRepaired(w, run, start)
  return end
  } finally {
    w.work.spent += w.work.chars - start
  }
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
  escapeCaretLabels(bare, group)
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
  pushAll(check.escapes, commentOpeners(check.w, group, groupNodes(group)))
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
function fallbackOpeners(w: Pick<Writer, 'switches'>, choices: StageBChoices, verified: Check): [TextNode, number][] {
  if (choices.moved.size > 0) w.switches.note(BARE_CARETS)
  if (!w.switches.bareCarets) return [...choices.reported.filter(escape => !choices.moved.has(escape)), ...verified.constructs]
  const moved = new Map<TextNode, Set<number>>()
  for (const [node, at] of choices.moved) {
    if (!moved.has(node)) moved.set(node, new Set())
    moved.get(node)?.add(at)
  }
  return [...choices.reported, ...verified.constructs].filter(([node, at]) => !moved.get(node)?.has(at))
}

/** The parse of `source`. Where only the reported openers were asked for, that is the bulk candidate and its parse again. */
function parseUnlessBulk(w: Writer, source: string, bulk: DocumentNode | null): DocumentNode {
  if (bulk === null || source.length <= CACHED_SOURCE || roundSources.get(bulk) !== source) return parseChunk(w, source)
  chargeReadback(w, source)
  return bulk
}

/** Keep only reported openers when the complete candidate did not read back. */
function stageBFallback(w: Writer, document: DocumentNode, bare: Check, verified: Check, original: SavedGroup, group: readonly Node[],
  first: boolean, end: number, lossStart: number, choices: StageBChoices, start: number): void {
  // C2-B-067, C2-W-124: a lost list or a node over a blank line never reads back, so its group is settled where every text of it does.
  if (verified.settlesByText && changes(verified) === 0) {
    reportStageBLosses(w, group, verified, verified, lossStart)
    return
  }
  const bulk = w.parsed
  if (settleNoteForm(w, leafBlocks(group), (clear, escapes) => {
    const saved = saveGroup(w, 0)
    clear()
    addEscapes(w, escapes)
    const check = stageBTrial(w, document, group, first, end, start)
    if (check !== null && !check.readsBack) restoreGroup(w, saved)
    return check === null || check.readsBack
  })) return
  dropTextBraceRepairs(verified, group)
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
  w.parsed = parseUnlessBulk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`, bulk)
  const fallback = compareGroup(w, document, group, first && !w.blankFirst, true, w.parsed)
  if (fallback.readsBack) {
    finishWriterLint(w, group, first && !w.blankFirst, end)
    return
  }
  if (lostWrapperOnly(w, group, first, lossStart)) return
  if (settlePendingNote(w, group, fallback, () => stageBTrial(w, document, group, first, end, start))) return
  dropTextBraceRepairs(fallback, group)
  const plain: PlainFallback = { host: group[0], candidate: saveGroup(w, end), forms: fallback.forms, earlier: verified.forms }
  if (w.authored !== null || w.facts !== null) deferredFallbacks.set(w, plain)
  else if (escapeFailingLeaves(w, group, first, end, start, plain) !== 'failed') return
  reportStageBLosses(w, group, bare, verified, lossStart)
}

/**
 * C2-W-088: what the plain fallback starts from. Where the authored-block fallback can still take the group, it waits
 * until that one has failed, so a form that reads back through its source keeps those bytes (carve#7872).
 */
interface PlainFallback {
  host: Node | undefined
  /** The reported-openers-only candidate, whose repairs stay where they read back. */
  candidate: SavedGroup
  /** The braced forms (C2-W-069, C2-W-070) the parse of the candidate asked for, and those of the bulk candidate. */
  forms: readonly Node[]
  earlier: readonly Node[]
}

const deferredFallbacks = new WeakMap<Writer, PlainFallback>()

export function dropPlainFallback(w: Writer): void {
  deferredFallbacks.delete(w)
}

/** Runs the plain fallback that waited for the authored source; true where the group then reads back. */
export function deferredPlainFallback(w: Writer, group: readonly Node[], first: boolean): boolean {
  const plain = deferredFallbacks.get(w)
  deferredFallbacks.delete(w)
  if (plain === undefined || plain.host === undefined || plain.host !== group[0]) return false
  return escapeFailingLeaves(w, group, first, plain.candidate.end, w.work.chars, plain) === 'kept'
}

/** Restore a snapshot through a copy, so a fallback that adds escapes leaves the snapshot intact. */
function restoreCopy(w: Writer, saved: SavedGroup): void {
  restoreGroup(w, saved)
  restoreGroup(w, saveGroup(w, saved.end))
}

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/g

/** The slot of `node` at `path` as blocks: inline nodes stand in a paragraph, since the lost CR of a line end belongs to a block. */
function slotBlocks(node: Node, path: string, children: readonly Node[]): readonly Node[] {
  const inlines = path === 'title' ? inlineTitleOf(node) : path === 'children' && isInlineParent(node) ? node.children : undefined
  return inlines === undefined ? children : [{ type: 'paragraph', children: inlines }]
}

/** A block to read alone, and its place in its container. */
interface LoneBlock { node: Node, parent: LoneBlock | null, at: number }

/** A node built only to be written and read, whose children the types do not check. */
function trialNode(node: object): Node {
  return node as Node
}

const FILLER = { type: 'paragraph', children: [{ type: 'text', value: 'x' }] }

/** In these a bullet, a bare dot or a marker of value 1 opens a list below a paragraph (C2-B-015). */
const ITEM_LIKE: ReadonlySet<string> = new Set(['list_item', 'definition_description', 'footnote'])

/**
 * `node` in containers that read its lines as its own do: a definition list or line block in its own place, a list
 * item, where only the first block can start with a task box (C2-B-046), or a quote.
 */
function inContainer(node: Node, { parent, at }: LoneBlock): Node {
  if (parent === null) return node
  const { type } = parent.node
  if (type === 'table') {
    const row = { type: 'table_row', children: [node] }
    const body = { type: 'table_body', children: [row] }
    return inContainer(trialNode({ type, columns: [{ type: 'table_column' }], children: [body] }), parent)
  }
  if (type === 'line_block') return inContainer(trialNode({ type, children: [node] }), parent)
  if (type === 'definition_list') {
    return inContainer(trialNode({ type, children: [node, { type: 'definition_description', children: [FILLER] }] }), parent)
  }
  if (!ITEM_LIKE.has(type)) return trialNode({ type: 'block_quote', children: [node] })
  const item = parent.node.type === 'list_item' && at === 0
    ? { type, task: parent.node.task, children: [node] } : { type: 'list_item', children: [FILLER, node] }
  return trialNode({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [item] })
}

/** What `read`, the parse of `tree`, holds for `node` inside it, or for its first part where it splits. */
function readLone(node: Node, tree: Node, read: readonly Node[]): Node | undefined {
  let expected: readonly Node[] = [tree]
  let found = read
  while (!expected.includes(node)) {
    const outer = expected.at(-1)
    const held = found.at(-1)
    if (outer === undefined || held?.type !== outer.type || found.length !== expected.length) return undefined
    expected = childNodes(outer)
    found = childNodes(held)
  }
  return found[expected.indexOf(node)]
}

/**
 * The texts of each leaf block, title and caption of `group` that does not read back; null where the budget is spent.
 * Each block is written and read alone: beside the others, a block that splits or swallows the next one would make them
 * look changed too. A block of a container is read in one, since a definition is one only outside (C2-B-081).
 */
function failingTexts(w: Writer, group: readonly Node[], first: boolean, crEnds: boolean, start: number, cells = true): TextNode[] | null {
  const saved = saveGroup(w, 0)
  const texts = readBlocksAlone(w, group, first, crEnds, start, sourceSize(saved.lines), cells)
  restoreGroup(w, saved)
  if (texts === null && group[0] !== undefined) refuseRepair(w, group[0])
  return texts
}

function readBlocksAlone(w: Writer, group: readonly Node[], first: boolean, crEnds: boolean, start: number,
  size: number, cells: boolean): TextNode[] | null {
  const texts: TextNode[] = []
  const blocks = group.map((node): LoneBlock => ({ node, parent: null, at: 0 }))
  const queue = (parent: LoneBlock): void => {
    const nodes = parent.node.type === 'table' ? tableCells(parent.node) : childNodes(parent.node)
    nodes.forEach((node, at) => blocks.push({ node, parent, at }))
  }
  for (let block = blocks.pop(); block !== undefined; block = blocks.pop()) {
    const alone = isContainer(block.node) || (cells && block.node.type === 'table')
    if (alone) queue(block)
    if (alone && !hasOwnText(block.node)) continue
    const node = withoutBlocks(block.node, alone)
    const tree = inContainer(node, block)
    const read = readAlone(w, group, tree, first, start, size)
    if (read === null) return null
    const found = readLone(node, tree, read)
    if (found === undefined || !groupEqual(w, [node], [found], crEnds)) addFailingSlots(w, [node, found], crEnds, queue, texts)
  }
  return texts
}

/** Null where the budget of a group of `size` characters is spent. A sole block was read with its group. */
function readAlone(w: Writer, group: readonly Node[], block: Node, first: boolean, start: number, size: number): readonly Node[] | null {
  if (group.length === 1 && block === group[0] && w.parsed !== null) return w.parsed.children
  resetLines(w)
  writeBlocks(w, [block], '', 0, false)
  if (!withinRepairBudget(w, start, size)) return null
  return parseChunk(w, `${first && !w.blankFirst && block === group[0] ? '' : '\n'}${w.lines.join('\n')}\n`).children
}

/** Add the texts of the changed slots of a block read alone; the blocks inside it are read alone themselves. */
function addFailingSlots(w: Writer, block: [Node, Node | undefined], crEnds: boolean, queue: (parent: LoneBlock) => void,
  texts: TextNode[]): void {
  const pending = [block]
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [node, parsed] = pair
    const slots = new Map<string, readonly Node[]>()
    if (parsed?.type === node.type) forEachSlot(parsed, (children, path) => { slots.set(path, slotBlocks(parsed, path, children)) })
    forEachSlot(node, (children, path) => {
      const found = slots.get(path)
      if (path === 'children' && isBlockParent(node)) queue({ node, parent: null, at: 0 })
      else if (path === 'children' && !isInlineParent(node) && found !== undefined) {
        children.forEach((child, at) => pending.push([child, found[at]]))
      } else if (found === undefined || !groupEqual(w, slotBlocks(node, path, children), found, crEnds)) {
        for (const below of groupNodes(children)) if (below.type === 'text') texts.push(below)
      }
    })
  }
}

const OUTER: ReadonlySet<string> = new Set(['list', 'definition_list', 'line_block'])

function isContainer(node: Node): boolean {
  return isBlockParent(node) || OUTER.has(node.type)
}

/** Whether a container has a title or caption, which can fail beside its blocks. */
function hasOwnText(node: Node): boolean {
  let own = false
  forEachSlot(node, (_, path) => { own ||= path !== 'children' && path !== 'columns' })
  return own
}

function tableCells(...nodes: readonly Node[]): Node[] {
  return [...groupNodes(nodes)].filter((node) => node.type === 'table_cell' && node.children.length > 0)
}

/** A container with a plain paragraph for its blocks, which can end it early and are read alone themselves. */
function withoutBlocks(node: Node, alone: boolean): Node {
  if (alone && node.type === 'table') return trialNode({ ...node, children: [] })
  return isBlockParent(node) && node.children.length > 0 ? trialNode({ ...node, children: [FILLER] }) : node
}

/** The texts inside the references of the group, which the next write reads from the sidecar (C2-W-075). */
function referenceTexts(group: readonly Node[]): Set<TextNode> {
  const texts = new Set<TextNode>()
  for (const node of groupNodes(group)) {
    if (!('key' in node) || node.key === undefined || !(node.type === 'link' || node.type === 'image')) continue
    for (const below of groupNodes(childNodes(node))) if (below.type === 'text') texts.add(below)
  }
  return texts
}

function escapePunctuation(w: Writer, texts: readonly TextNode[]): void {
  addEscapes(w, texts.flatMap((node) => [...node.value.matchAll(ASCII_PUNCTUATION)]
    .map((match): [TextNode, number] => [node, match.index])))
}

/**
 * C2-W-088, plain fallback: every ASCII punctuation character of each leaf block, title and caption that did not read
 * back. The texts of references come first: where they are the cause, a second format takes the reference verbatim and
 * would write the text around it bare.
 */
/** In the rows that hold one of `texts`: the backticks that pair with a later run of their line. */
function pairedRuns(w: Writer, group: readonly Node[], texts: readonly TextNode[]): PairedBacktick[] {
  const failing = new Set<Node>(texts)
  return groupNodes(group).filter((node) => node.type === 'table').flatMap((table) => groupNodes([table])
    .filter((node) => node.type === 'table_row').filter((row) => groupNodes([row]).some((below) => failing.has(below)))
    .flatMap((row) => pairedBackticks(w, row, (cell, count) => fragmentLines(w, table, row, cell, count))))
}

/** Those of `places` that no escape stands at yet. */
function withoutEscape(w: Writer, places: readonly PairedBacktick[]): PairedBacktick[] {
  const escaped = new Map([...new Set(places.map(([node]) => node))].map((node) => [node, new Set(w.escapes.get(node))]))
  return places.filter(([node, at]) => escaped.get(node)?.has(at) !== true)
}

/**
 * Which paired backticks are escaped, one choice after the other. An escape can free a backtick of a destination, which
 * takes none, so those come first that the line needs, then those that leave a run its length as a closer, and those for
 * the row attribute last.
 */
const PAIR_ROUNDS: readonly ((place: PairedBacktick) => boolean)[] = [
  ([, , by]) => by === 'crossing', ([node, at, by]) => by === 'cells' && node.value[at - 1] !== CODE_MARK,
  ([, , by]) => by === 'cells', () => true,
]

/** The steps of the plain fallback; each adds escapes or forms to the one before, and is null where the budget is spent. */
function* plainSteps(w: Writer, group: readonly Node[], first: boolean, start: number,
  plain: PlainFallback): Generator<boolean | null, void, void> {
  const crEnds = hasLineEndCrs(w)
  const escaped = new Set<TextNode>()
  const escape = (texts: readonly TextNode[]): boolean => {
    const added = texts.filter((node) => !escaped.has(node))
    escapePunctuation(w, added)
    for (const node of added) escaped.add(node)
    return added.length > 0
  }
  const failing = (cells: boolean): TextNode[] | null => failingTexts(w, group, first, crEnds, start, cells)
  const inside = referenceTexts(group)
  let texts = failing(true)
  for (const node of plain.forms) setForm(w, node)
  const references = texts?.filter((node) => inside.has(node)) ?? []
  if (texts !== null && references.length > 0 && references.length < texts.length) {
    yield escape(references)
    // A block that its reference alone made fail reads back now and keeps the text around it.
    texts = failing(true)
  }
  yield texts && (escape(texts) || plain.forms.length > 0)
  // What still fails does so through a cell beside it.
  texts = failing(false)
  let runs = texts === null ? [] : withoutEscape(w, pairedRuns(w, group, texts))
  for (const isChosen of PAIR_ROUNDS) {
    const chosen = runs.filter(isChosen)
    if (chosen.length === 0) continue
    addEscapes(w, chosen.map(([node, at]) => [node, at]))
    yield true
    texts = failing(false)
    runs = texts === null ? [] : withoutEscape(w, pairedRuns(w, group, texts))
  }
  yield texts && escape(texts)
  // The bulk candidate asked for its forms beside marks that are escaped now, so they come late.
  const asked = new Set(plain.forms)
  for (const node of plain.earlier) setForm(w, node)
  yield plain.earlier.some((node) => !asked.has(node))
  yield escape([...groupNodes(group)].filter((node) => node.type === 'text'))
  yield leaveBareTargets(w, group, inside)
}

/** The repair path comes before this step: where it reads back it takes fewer escapes. */
function leaveBareTargets(w: Writer, group: readonly Node[], inside: ReadonlySet<TextNode>): boolean {
  const places = behindTargets(w, group, inside)
  if (w.work.targets !== 'bare') {
    if (places.length > 0) w.work.targets = 'found'
    return false
  }
  for (const node of places) w.escapes.set(node, unticked(w, node))
  return places.length > 0
}

/** The escapes of `node` at other characters than backticks. */
function unticked(w: Writer, node: TextNode): number[] {
  return (w.escapes.get(node) ?? []).filter((at) => node.value[at] !== CODE_MARK)
}

/**
 * The texts with an escaped backtick that stand behind a destination or a key with a backtick in their cell. That one takes
 * no escape, and each escaped backtick is a run of one that can close it (C2-I-017), so they stay bare.
 */
function behindTargets(w: Writer, group: readonly Node[], inside: ReadonlySet<TextNode>): TextNode[] {
  return tableCells(...group).flatMap((cell) => {
    // Backward, the nodes stand in written order, each behind its content.
    const nodes = groupNodes([cell]).reverse()
    const target = nodes.findIndex((node) => targetOf(node).includes(CODE_MARK))
    return target < 0 ? [] : nodes.slice(target).filter((node): node is TextNode => node.type === 'text' && !inside.has(node) &&
      unticked(w, node).length !== (w.escapes.get(node)?.length ?? 0))
  })
}

function targetOf(node: Node): string {
  if (node.type !== 'link' && node.type !== 'image') return ''
  return node.key ?? (node.type === 'link' ? node.href : node.src) ?? ''
}

function escapeFailingLeaves(w: Writer, group: readonly Node[], first: boolean, end: number, start: number,
  plain: PlainFallback): 'kept' | 'refused' | 'failed' {
  const saved = saveGroup(w, end)
  restoreCopy(w, { ...plain.candidate, losses: saved.losses })
  for (const changed of plainSteps(w, group, first, start, plain)) {
    if (changed === null) return 'refused'
    const kept = changed ? plainTrial(w, group, first, end, start) : 'failed'
    if (kept !== 'failed') return kept
  }
  restoreGroup(w, saved)
  return 'failed'
}

function plainTrial(w: Writer, group: readonly Node[], first: boolean, end: number, start: number): 'kept' | 'refused' | 'failed' {
  const lead = first && !w.blankFirst
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (!stageBWithinBudget(w, group, start)) return 'refused'
  w.parsed = parseChunk(w, `${lead ? '' : '\n'}${w.lines.join('\n')}\n`)
  if (!groupEqual(w, group, w.parsed.children)) return 'failed'
  finishWriterLint(w, group, lead, end)
  return 'kept'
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
  for (const [node, field] of losses) if (affected?.has(node) !== true) loseUnread(w, node, field)
  if (changed !== null) loseUnread(w, changed.node, null)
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
      if (span !== undefined) loseUnread(w, span, null)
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
  // Only a node of the group has a parent here, so the losses of the other groups are not walked.
  const lost = [...parents.keys()].filter((node) => w.lost.has(node))
  for (const node of [...losses.map(([item]) => item), ...lost]) {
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
  const splitOff = new Map<Node, NodesInLines>()
  const blocks = withReadBlocks(expected, actual)
  for (let at = 0; at < Math.min(blocks.length, actual.length); at++) {
    const tree = blocks[at]
    const read = actual[at]
    if (tree !== undefined && read !== undefined) pending.push([tree, read])
  }
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [tree, read] = pair
    if (tree.type !== read.type) continue
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    forEachSlot(tree, (nodes, path) => {
      const readChildren = slots.get(path) ?? []
      const children = withReadBlocks(nodes, readChildren)
      if (children.length > 1 && readChildren.length === 1 && readChildren[0]?.type === 'text') {
        reportCollapsedSlot(w, tree, children, survivingBreaks, splitOff.get(read))
      } else {
        // C2-W-124: a line feed in a value splits a line of a line block, and what stands behind it reads back in the next ones.
        const extra = tree.type === 'line_block' ? readChildren.length - children.length : 0
        const lines = extra > 0 ? new LineNodes(readChildren, extra) : undefined
        for (let at = 0; at < Math.min(children.length, readChildren.length); at++) {
          const tree = children[at]
          const read = readChildren[at]
          if (tree === undefined || read === undefined) continue
          pending.push([tree, read])
          if (lines !== undefined) splitOff.set(read, { lines, at })
        }
      }
    })
  }
}

/** The nodes in the lines of a line block, of which the parse gives `extra` more than the tree has. */
class LineNodes {
  private readonly lines: readonly Node[]
  private readonly extra: number
  /** The index of the line of each node, by the key of the node and in order. */
  private places: Map<string, number[]> | undefined

  constructor(lines: readonly Node[], extra: number) {
    this.lines = lines
    this.extra = extra
  }

  /** The `nodes` that the `extra` lines behind line `at` do not hold. */
  missing(nodes: readonly Node[], at: number): readonly Node[] {
    const places = this.places ??= this.index()
    const used = new Map<string, number>()
    return nodes.filter((node) => {
      const key = treeKey(node)
      const lines = places.get(key) ?? []
      const next = used.get(key) ?? firstBehind(lines, at)
      const line = lines[next]
      if (line === undefined || line > at + this.extra) return true
      used.set(key, next + 1)
      return false
    })
  }

  private index(): Map<string, number[]> {
    const places = new Map<string, number[]>()
    for (const [at, line] of this.lines.entries()) {
      for (const node of childNodes(line)) {
        const key = treeKey(node)
        const lines = places.get(key)
        if (lines === undefined) places.set(key, [at])
        else lines.push(at)
      }
    }
    return places
  }
}

interface NodesInLines { readonly lines: LineNodes, readonly at: number }

function notSplitOff(nodes: readonly Node[], splitOff: NodesInLines | undefined): readonly Node[] {
  return splitOff === undefined ? nodes : splitOff.lines.missing(nodes, splitOff.at)
}

/** The index of the first entry of the ordered `lines` above `line`. */
function firstBehind(lines: readonly number[], line: number): number {
  let low = 0
  let high = lines.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((lines[middle] ?? line) > line) high = middle
    else low = middle + 1
  }
  return low
}

/** A single parsed text can hide nodes or incompatible fields of adjacent text. */
function reportCollapsedSlot(w: RepairWriter, owner: Node,
  children: readonly Node[], survivingBreaks: ReadonlySet<Node>, splitOff: NodesInLines | undefined): void {
  if (children.every((child) => child.type === 'text') && children.some(hasTextFields)) {
    const leading = children[0]
    if (leading?.type === 'text' && leading.value.length > 0 && leading.value.trim() === '' &&
      children.slice(1).some(hasTextFields)) {
      lose(w, leading, 'value')
      for (const child of children.slice(1)) if (hasTextFields(child)) lose(w, child, '')
      return
    }
    loseUnread(w, owner, null)
    return
  }
  const collapsed = children.filter((child) => child.type !== 'text' && !survivingBreaks.has(child))
  if (collapsed.length <= 1 && collapsed[0]?.type !== 'comment') return
  for (const child of notSplitOff(collapsed, splitOff)) loseUnread(w, child, null)
}

/** Adjacent text with incompatible fields coalesces to one node on readback. */
function hasTextFields(node: Node): boolean {
  return node.type === 'text' && Object.keys(node).some((key) =>
    key !== 'type' && key !== 'value' && key !== 'pos' && key !== 'segments')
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
