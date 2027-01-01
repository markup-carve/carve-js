// C2-W-002, C2-W-117: a loss that every spelling has keeps its group from reading back, which stops the repair of the texts
// beside it. The group is then judged, and written once more where it has to be, as the tree without what was lost.
import { captionedFence, captionOf, childNodes, type DocumentNode, isInlineParent, isQualifiedExtension, type Node } from './ast.ts'
import { pushAll } from './arrays.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { groupEnd } from './write-group-shape.ts'
import type { EarlyState } from './write-plan-group.ts'
import type { groupEqual, readsBack } from './write-plan-readback.ts'
import { LostNodes } from './write-lost-nodes.ts'
import { countNodes, type OwnEscapeSteps, takeOwnEscapes, writtenNodes } from './write-own-escapes.ts'
import { readbackParse } from './write-readback.ts'
import type { repairBudget } from './write-repair-state.ts'
import { resetRewriteCache } from './write-rewrites.ts'
import { isWrittenBelow } from './write-source-places.ts'
import { isLostWhole, keepLosses, lose, type LossMark, markLosses, rollBackLosses, type Writer } from './write-state.ts'
import { CODE_LIKE, HEADING_MAX } from './write-tables.ts'
import type { WriterRun } from './write.ts'

/** The steps of a group write, which are passed in to stay out of their import cycle. */
export interface GroupSteps extends OwnEscapeSteps {
  readonly groupEnd: typeof groupEnd
  readonly groupEqual: typeof groupEqual
  readonly readsBack: typeof readsBack
  readonly repairBudget: typeof repairBudget
}

/** A part of the tree that no spelling holds, with the edit that takes it out and gives the way back. */
interface LostPart {
  readonly node: Node
  readonly field: string | null
  readonly remove: () => () => void
  /** Whether it stands for no line, as an empty text or a soft break at an edge. */
  readonly isLineless?: boolean
  /** Whether it is a soft break in front of its block. */
  readonly isLeading?: boolean
  /** Whether it is such a break and no text stands behind it, so that another write of the block helps nothing. */
  readonly isIdle?: boolean
  /** Whether it is a soft break at an edge of a block that is still one with it, as a heading with one in front is not. */
  readonly isOutside?: boolean
}

function replaced<T extends object, K extends keyof T>(node: T, field: K, value: T[K]): () => void {
  const before = node[field]
  node[field] = value
  return () => { node[field] = before }
}

/** The edit for the lost `field` of `node`, where the rest of the node is written as usual. */
function fieldEdit(node: Node, field: string): LostPart['remove'] | null {
  if (field === 'level' && node.type === 'heading') return () => replaced(node, 'level', HEADING_MAX)
  if (field === 'spacing' && node.type === 'list') {
    return () => replaced(node, 'spacing', node.spacing === 'loose' ? 'tight' : 'loose')
  }
  if (field === 'groupLabel' && 'groupLabel' in node) return () => replaced(node, 'groupLabel', undefined)
  if (field === 'tocTarget' && node.type === 'directive') return () => replaced(node, 'tocTarget', undefined)
  if (field === 'short' && node.type === 'caption') return () => replaced(node, 'short', undefined)
  return null
}

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])

type Breaks = readonly Node[]

/** The soft breaks in front of and behind the content of `children`, which are blank lines beside the block. */
function edgeBreaks(children: readonly Node[]): [leading: Breaks, trailing: Breaks] {
  let first = 0
  while (children[first]?.type === 'soft_break') first++
  let last = children.length
  while (last > first && children[last - 1]?.type === 'soft_break') last--
  return first === last ? [[], []] : [children.slice(0, first), children.slice(last)]
}

const isEmptyText = (node: Node): boolean => node.type === 'text' && node.value === ''
const standsForNoText = (node: Node): boolean => node.type === 'soft_break' || isEmptyText(node)

/** What was lost of a `block` of `parent` that stands for no line: itself, the empty texts in it, or both. */
function emptyLosses(w: Writer, parent: Node, block: Node): Node[] {
  const children = childNodes(block)
  if (!LEAVES.has(block.type) || !children.every(isEmptyText)) return []
  const lost = [block, ...children].filter((node) => isLostWhole(w, node))
  // No source holds such a paragraph. The loss of a field above it hides that, and that of the whole parent stands for it.
  const isHidden = lost.length === 0 && !isLostWhole(w, parent) && block.type === 'paragraph' && block.attrs === undefined &&
    block.lang === undefined
  return isHidden ? [block] : lost
}

/** Whether a wrapper in `children` did not read back, or lost a text in it. */
function harmsWrapper(w: Writer, children: readonly Node[]): boolean {
  return children.some((node) => {
    const content = childNodes(node)
    return content.length > 0 && (isLostWhole(w, node) || content.some((each) => each.type === 'text' && w.lost.has(each)))
  })
}

/** The edits that take out the lost children of `parent` that stand for no line, so that the others read back without them. */
function linelessParts(w: Writer, parent: Node): LostPart[] {
  const children = childNodes(parent)
  const isLeaf = LEAVES.has(parent.type)
  if (!isWrittenBelow(parent, 'children') || (!isLeaf && isInlineParent(parent))) return []
  // One report stands for a run of breaks. The report of a block that they break gives way to one of the run.
  const holdsText = !children.every(standsForNoText)
  const isGone = (node: Node): boolean => holdsText ? w.lost.has(node) : isLostWhole(w, node)
  const isHarmed = isLeaf && holdsText && harmsWrapper(w, children)
  const [leading, trailing] = isLeaf
    // No source gives a break at the end, also where its own report is still to come.
    ? edgeBreaks(children).map((run, side) => (side === 1 && isHarmed) || isLostWhole(w, parent) || run.some(isGone) ? run : []) : []
  // An empty text that stays apart from any other one gives nothing (C2-A-161).
  const hollow = isHarmed ? children.filter(isEmptyText) : []
  const empty = isLeaf ? hollow : children.filter((node) => emptyLosses(w, parent, node).length > 0)
  const gone = new Set([...leading ?? [], ...trailing ?? [], ...empty])
  const front = new Set(leading)
  const named = (run: Breaks = []): Breaks => {
    const lost = run.filter((node) => isLostWhole(w, node))
    return lost.length > 0 || run.some((node) => w.lost.has(node)) ? lost : run.slice(0, 1)
  }
  const holder = parent as Node & { children: Node[] }
  const reported = isLeaf ? [...named(leading), ...hollow, ...named(trailing)] : empty.flatMap((node) => emptyLosses(w, parent, node))
  // A break without a report of its own can have lost a field, which has one.
  const places = [...reported.map((node) => ({ node, field: null })),
    ...[...gone].flatMap((node) =>
      isLostWhole(w, node) || reported.includes(node) ? [] : w.lost.fieldsOf(node).map((field) => ({ node, field })))]
  // The first edit takes out all of them, and each has a report of its own.
  return places.map(({ node, field }, at) => ({
    node, field, isLineless: true, isLeading: parent.type !== 'heading' && front.has(node),
    isIdle: parent.type !== 'heading' && front.has(node) && !holdsText,
    isOutside: isLeaf && (parent.type !== 'heading' || !front.has(node)),
    remove: at > 0 ? () => () => {} : () => replaced(holder, 'children', holder.children.filter((child) => !gone.has(child))),
  }))
}

/** The edit that takes the caption without any content off the block `node`. */
function emptyCaption(node: Node): LostPart | null {
  const holder = captionOf(node) === undefined ? captionedFence(node) : node
  const caption = holder === undefined ? undefined : captionOf(holder)
  if (holder === undefined || !('caption' in holder) || caption === undefined ||
    caption.children.some((block) => childNodes(block).length > 0)) return null
  return { node: caption, field: null, remove: () => replaced(holder, 'caption', undefined) }
}

const FIELDS = ['level', 'spacing', 'groupLabel', 'tocTarget', 'short'] as const

/**
 * The parts of `nodes` that were lost, here or at another place of a node that stands twice in the tree. A field that is
 * `taken` out already stays as it is.
 */
function lostParts(w: Writer, nodes: readonly Node[], taken: LostNodes): LostPart[] {
  return nodes.flatMap((node) => {
    const fields = FIELDS.flatMap((field) => {
      const remove = w.lost.holds(node, field) && !taken.holds(node, field) ? fieldEdit(node, field) : null
      return remove === null ? [] : [{ node, field, remove }]
    })
    return [...fields, ...linelessParts(w, node)]
  })
}

/** Runs `action` on the tree without `parts`. The caches of the writer read the edited nodes, so they start anew. */
function withoutParts<T>(w: Writer, parts: readonly LostPart[], action: () => T): T {
  const forget = (): void => {
    resetRewriteCache()
    w.probes.clear()
  }
  const undo: (() => void)[] = [replaced(w, 'besideLosses', true)]
  try {
    for (const { remove } of parts) undo.push(remove())
    forget()
    return action()
  } finally {
    for (const restore of undo.reverse()) restore()
    forget()
  }
}

type Ranks = Map<Node | null, Map<string, number>>

function stepOf(w: Writer, entry: Diagnostic): string {
  return `${entry.code} ${w.losses.steps?.get(entry) ?? ''}`
}

function lossRanks(w: Writer, mark: LossMark): Ranks {
  const ranks: Ranks = new Map()
  w.losses.entries.slice(mark.entries).forEach((entry, at) => {
    const node = w.losses.nodes[mark.entries + at] ?? null
    const steps = ranks.get(node) ?? new Map<string, number>()
    ranks.set(node, steps.set(stepOf(w, entry), at))
  })
  return ranks
}

/** What the first write of a group lost, and the parts that the next one goes without. */
interface FirstLosses {
  readonly ranks: Ranks
  readonly parts: readonly LostPart[]
  /** Whether its lines read back as the tree without `parts`. */
  readonly isRead: boolean
  /** The blocks and texts that its lines give. */
  readonly outline: string
  /** The texts of the tree that its lines give. */
  readonly texts: readonly string[]
}

/** Whether the write behind `mark` hides that the first one lost a block that holds blocks. */
function hidesLoss(w: Writer, mark: LossMark, { ranks, parts }: FirstLosses): boolean {
  const seen = new Set([...w.losses.nodes.slice(mark.entries), ...parts.map(({ node }) => node)])
  return [...ranks.keys()].some((node) => node !== null && 'children' in node && !isInlineParent(node) && !seen.has(node))
}

/** Whether each loss behind `mark` is one of `known`, so that the write behind it lost nothing else. */
function losesNoMore(w: Writer, mark: LossMark, known: Ranks): boolean {
  return w.losses.entries.slice(mark.entries).every((entry, at) =>
    known.get(w.losses.nodes[mark.entries + at] ?? null)?.has(stepOf(w, entry)) === true)
}

/** The losses of one node keep the order in which the first write reported them (C2-W-158). */
function orderAs(w: Writer, mark: LossMark, ranks: Ranks): void {
  const { entries, nodes } = w.losses
  const ranked = entries.slice(mark.entries).map((entry, at) => {
    const node = nodes[mark.entries + at] ?? null
    return { entry, node, rank: ranks.get(node)?.get(stepOf(w, entry)) ?? ranks.size + entries.length }
  }).sort((a, b) => a.rank - b.rank)
  ranked.forEach(({ entry, node }, at) => {
    entries[mark.entries + at] = entry
    nodes[mark.entries + at] = node
  })
}

/** The arguments of a write of the group of blocks from `from`. */
interface GroupWrite {
  readonly steps: GroupSteps
  readonly run: WriterRun
  readonly document: DocumentNode
  readonly from: number
  readonly first: boolean
}

/** C2-W-133: the check and the second write are optional, so they run only where the budget has room for them. */
export function hasRoom(w: Writer, { repairBudget }: GroupSteps, charged: number): boolean {
  const size = w.lines.reduce((total, line) => total + line.length + 1, 1)
  return w.work.spent + 2 * Math.max(charged, size) <= repairBudget(w, size)
}

const parsedLines = (w: Writer, first: boolean): DocumentNode => readbackParse(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)

/** The blocks and texts of `nodes`, without the breaks, the empty leaves and the fields that can be lost. */
function outline(nodes: readonly Node[]): string {
  return writtenNodes(nodes)
    .filter((node) => !standsForNoText(node) && !(LEAVES.has(node.type) && childNodes(node).every(standsForNoText)))
    .map((node) => node.type === 'text' ? node.value : `<${node.type}>`).join('')
}

function textValues(nodes: readonly Node[]): string[] {
  return writtenNodes(nodes).flatMap((node) => node.type === 'text' && node.value !== '' ? [node.value] : [])
}

/** The blocks and texts that the written lines give, and which texts of `blocks` are among them. */
function readLines(w: Writer, blocks: readonly Node[], first: boolean): Pick<FirstLosses, 'outline' | 'texts'> {
  const before = w.work.chars
  try {
    const read = parsedLines(w, first).children
    const given = new Set(textValues(read))
    return { outline: outline(read), texts: textValues(blocks).filter((value) => given.has(value)) }
  } finally {
    w.work.spent += w.work.chars - before
  }
}

type Reading = 'same' | 'stray code' | 'other'

/** How the written lines read beside the tree without the lost parts. */
function readingOf(w: Writer, { readsBack }: GroupSteps, blocks: readonly Node[], first: boolean): Reading {
  const spansIn = (nodes: readonly Node[]): number => writtenNodes(nodes).filter(({ type }) => CODE_LIKE.has(type)).length
  const before = w.work.chars
  try {
    if (readsBack(w, blocks, first)) return 'same'
    return spansIn(parsedLines(w, first).children) > spansIn(blocks) ? 'stray code' : 'other'
  } finally {
    w.work.spent += w.work.chars - before
  }
}

/**
 * Whether another write can help. The write of `write-stray-code.ts` escapes the backticks of a leaf that holds a loss.
 * C2-W-088: the loss of a caption or field alone made each candidate fail, so lines that read back can lack escapes of a
 * reported kind.
 */
function needsWrite(w: Writer, reading: Reading, parts: readonly LostPart[]): boolean {
  if (reading === 'same') return w.escapes.size > 0 && parts.some(({ isLineless }) => isLineless !== true)
  return parts.some(({ isIdle, isOutside }) => reading === 'other' ? isIdle !== true : isOutside !== true)
}

/** How often a group is written at most: a loss can hide another one below it, which only the next write reports. */
const MAX_WRITES = 4

interface Attempt extends GroupWrite {
  /** How often the group can be written, this one included. */
  readonly writes: number
  /** What the attempts before took out. */
  readonly taken: LostNodes
}

/** How a group was written. */
interface Written {
  readonly end: number
  /** Whether the lines are the best of the attempts. */
  readonly isSettled: boolean
  /** Whether they read back as the tree without `parts`. */
  readonly isRead: boolean
  /** What the attempts went without, in the order in which they took it out. */
  readonly parts: readonly LostPart[]
}

/** The captions below `nodes` without any content, which every write loses. */
function emptyCaptions(nodes: readonly Node[]): LostPart[] {
  const found: LostPart[] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const part = emptyCaption(node)
    if (part !== null) found.push(part)
    // An extension writes its record or its fallback in place of its slots.
    if (node.type !== 'table' && !isInlineParent(node) && !isQualifiedExtension(node)) pushAll(pending, childNodes(node))
  }
  return found
}

/** Writes the group of blocks from `from` and returns its end. */
export function writeGroupBesideLosses(w: Writer, group: GroupWrite): number {
  const { steps, run, document, from, first } = group
  const mark = markLosses(w)
  // Known before the write, such a caption costs no second one.
  const empty = run.check && run.path === 'plan'
    ? emptyCaptions(document.children.slice(from, steps.groupEnd(w, document.children, from))) : []
  if (empty.length > 0) {
    const end = withoutParts(w, empty, () => writeGroupBesideLosses(w, group))
    reportParts(w, empty, mark, new Map())
    return end
  }
  const { end, isRead, parts } = writeSettled(w, { ...group, writes: MAX_WRITES, taken: new LostNodes() })
  if (isRead || !run.check || run.path !== 'plan' || steps.refused(w) || !hasRoom(w, steps, 0)) return end
  const ranks = lossRanks(w, mark)
  const blocks = document.children.slice(from, end)
  const isTaken = withoutParts(w, parts, () =>
    takeOwnEscapes(w, { steps, run, document, blocks, first: first && !w.blankFirst, mark }))
  if (isTaken) reportParts(w, parts, mark, ranks)
  return end
}

function reportParts(w: Writer, parts: readonly LostPart[], mark: LossMark, ranks: Ranks): void {
  for (const { node, field } of parts) lose(w, node, field)
  orderAs(w, mark, ranks)
}

/** Writes the group once or more. It is settled where the lines read back as the tree without the parts that were lost. */
function writeSettled(w: Writer, group: Attempt): Written {
  const { steps, run, document, from, first, writes, taken } = group
  const start = steps.saveEarlyState(w)
  const { chars, spent } = w.work
  const mark = start.losses
  const end = steps.writeShieldedGroup(w, run, document, from, first)
  if (w.losses.entries.length === 0) return { end, isSettled: true, isRead: true, parts: [] }
  if (!run.check || run.path !== 'plan' || steps.refused(w)) return { end, isSettled: false, isRead: false, parts: [] }
  const blocks = document.children.slice(from, end)
  const parts = lostParts(w, writtenNodes(blocks), taken)
  for (const { node, field } of parts) taken.add(node, field)
  const charged = Math.max(w.work.spent - spent, w.work.chars - chars)
  const isWhole = w.losses.entries.length === mark.entries
  if (parts.length === 0) return { end, isSettled: isWhole, isRead: isWhole, parts }
  if (!hasRoom(w, steps, charged)) return { end, isSettled: false, isRead: false, parts: [] }
  const ranks = lossRanks(w, mark)
  const { isRead, again } = withoutParts(w, parts, () => {
    const reading = readingOf(w, steps, blocks, first && !w.blankFirst)
    const again = writes > 1 && needsWrite(w, reading, parts)
      ? writeAgain(w, group, start, end, {
        ranks, parts, isRead: reading === 'same', ...readLines(w, blocks, first && !w.blankFirst),
      }) : null
    return { isRead: reading === 'same', again }
  })
  const isSettled = isRead || again !== null
  if (isSettled) reportParts(w, parts, mark, ranks)
  return { end, isSettled, isRead: isRead || again?.isRead === true, parts: [...parts, ...again?.parts ?? []] }
}

/** Whether each node that the write behind `mark` lost and `known` does not have is of a type that its lines give too seldom. */
function namesMissing(w: Writer, mark: LossMark, known: Ranks, blocks: readonly Node[], first: boolean): boolean {
  const own = countNodes(blocks)
  const read = countNodes(parsedLines(w, first).children)
  return w.losses.nodes.slice(mark.entries).every((node, at) => {
    const entry = w.losses.entries[mark.entries + at]
    if (node === null || entry === undefined || known.get(node)?.has(stepOf(w, entry)) === true) return true
    return isLostWhole(w, node) && (read.get(node.type) ?? 0) < (own.get(node.type) ?? 0)
  })
}

/** Whether the write behind `mark`, which does not settle the group, is better than the `known` first one. */
function isBetter(w: Writer, mark: LossMark, known: FirstLosses, blocks: readonly Node[], first: boolean): boolean {
  // The write beside leading breaks alone drops their blank lines, which is no gain by itself.
  const isKnown = losesNoMore(w, mark, known.ranks)
  const isHidden = hidesLoss(w, mark, known)
  const canStand = isKnown && known.parts.some(({ isLeading }) => isLeading !== true)
  if (canStand && !isHidden) return true
  const whole = outline(blocks)
  if (!canStand && known.outline === whole) return false
  const { outline: read } = readLines(w, [], first)
  // Of two writes that lose the same blocks and texts, the one that also reports a lost block is better.
  return read === whole || (read === known.outline && !isKnown && !isHidden && namesMissing(w, mark, known.ranks, blocks, first))
}

/** Writes the group again from `start`. Null, with the first write back, where the new one is neither settled nor better. */
function writeAgain(w: Writer, group: Attempt, start: EarlyState, end: number, known: FirstLosses): Written | null {
  const { steps, run: { stats } } = group
  const mark = start.losses
  const { movedLosses = 0 } = stats
  const saved = steps.saveGroup(w, end)
  const report = keepLosses(w, mark)
  steps.restoreEarlyState(w, start)
  const again = writeSettled(w, { ...group, writes: group.writes - 1 })
  const blocks = group.document.children.slice(group.from, end)
  const isFirst = group.first && !w.blankFirst
  // A write that is only better than the one before it can still lose a text that the first one gives.
  const givesTexts = (): boolean => {
    const given = new Set(readLines(w, blocks, isFirst).texts)
    return known.texts.every((value) => given.has(value))
  }
  const isKept = again.isRead ||
    (!known.isRead && ((again.isSettled && givesTexts()) || isBetter(w, mark, known, blocks, isFirst)))
  if (again.end === end && !steps.refused(w) && isKept) return again
  rollBackLosses(w, mark)
  report()
  steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
  stats.movedLosses = movedLosses
  return null
}
