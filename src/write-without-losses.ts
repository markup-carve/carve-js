// C2-W-002, C2-W-117: a loss that every spelling has keeps its group from reading back, which stops the repair of the texts
// beside it. The group is then judged, and written once more where it has to be, as the tree without what was lost.
import { childNodes, type DocumentNode, isInlineParent, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { type EarlyState, restoreEarlyState, saveEarlyState } from './write-plan-group.ts'
import { readsBack } from './write-plan-readback.ts'
import { restoreGroup, saveGroup } from './write-repair-group.ts'
import { groupNodes, refused, repairBudget, sourceSize, writeShieldedGroup } from './write-repair-state.ts'
import { resetRewriteCache } from './write-rewrites.ts'
import { keepLosses, lose, type LossMark, markLosses, rollBackLosses, type Writer } from './write-state.ts'
import { HEADING_MAX } from './write-tables.ts'
import type { WriterRun } from './write.ts'

/** A part of the tree that no spelling holds, with the edit that takes it out and gives the way back. */
interface LostPart { readonly node: Node, readonly field: string | null, readonly remove: () => () => void }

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
  if (field === 'valign' && node.type === 'table_cell') return () => replaced(node, 'valign', undefined)
  return null
}

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])

/** The soft breaks at both ends of `children`, which are blank lines beside the block. */
function edgeBreaks(children: readonly Node[]): readonly Node[] {
  let first = 0
  while (children[first]?.type === 'soft_break') first++
  let last = children.length
  while (last > first && children[last - 1]?.type === 'soft_break') last--
  return first === last ? [] : [...children.slice(0, first), ...children.slice(last)]
}

/** The children of `parent` that were reported and stand for no line, so that the others read back as they are without them. */
function lineless(parent: Node, lost: ReadonlySet<Node>): Node[] {
  const children = childNodes(parent)
  const found = LEAVES.has(parent.type) ? edgeBreaks(children)
    : isInlineParent(parent) ? [] : children.filter((node) => LEAVES.has(node.type) && childNodes(node).length === 0)
  return found.filter((node) => lost.has(node))
}

/** The parts of `group` that the losses behind `mark` name. */
function lostParts(w: Writer, group: readonly Node[], mark: LossMark): LostPart[] {
  const parts: LostPart[] = []
  const whole = new Set<Node>()
  w.losses.entries.slice(mark.entries).forEach((entry, at) => {
    const node = w.losses.nodes[mark.entries + at]
    if (!node) return
    if (entry.code === 'structure-unspellable') whole.add(node)
    const field = w.losses.steps?.get(entry)?.slice(1)
    const remove = field === undefined ? null : fieldEdit(node, field)
    if (field !== undefined && remove !== null) parts.push({ node, field, remove })
  })
  if (whole.size === 0) return parts
  for (const parent of groupNodes(group)) {
    const gone = new Set(lineless(parent, whole))
    if (gone.size === 0) continue
    const holder = parent as Node & { children: Node[] }
    const [first, ...rest] = gone
    parts.push({ node: first!, field: null, remove: () => replaced(holder, 'children', holder.children.filter((node) => !gone.has(node))) })
    for (const node of rest) parts.push({ node, field: null, remove: () => () => {} })
  }
  return parts
}

/** Runs `action` on the tree without `parts`. The caches of the writer read the edited nodes, so they start anew. */
function withoutParts<T>(w: Writer, parts: readonly LostPart[], action: () => T): T {
  const forget = (): void => {
    resetRewriteCache()
    w.probes.clear()
  }
  const undo = parts.map(({ remove }) => remove())
  forget()
  try {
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

/** C2-W-133: the check and the second write are optional, so they run only where the budget has room for them. */
function hasRoom(w: Writer, charged: number): boolean {
  const size = sourceSize(w.lines)
  return w.work.spent + 2 * Math.max(charged, size) <= repairBudget(w, size)
}

/** How often a group is written at most: a loss can hide another one below it, which only the next write reports. */
const MAX_WRITES = 4

/** The arguments of a write of the group of blocks from `from`. */
interface GroupWrite { readonly run: WriterRun, readonly document: DocumentNode, readonly from: number, readonly first: boolean }

/** Writes the group of blocks from `from` and returns its end. */
export function writeGroupBesideLosses(w: Writer, run: WriterRun, document: DocumentNode, from: number, first: boolean): number {
  return writeSettled(w, { run, document, from, first }, MAX_WRITES).end
}

/** Writes the group, up to `writes` times. It is settled where the lines read back as the tree without the parts that were lost. */
function writeSettled(w: Writer, group: GroupWrite, writes: number): { end: number, isSettled: boolean } {
  const { run, document, from, first } = group
  const start = saveEarlyState(w)
  const { chars, spent } = w.work
  const mark = start.losses
  const end = writeShieldedGroup(w, run, document, from, first)
  if (w.losses.entries.length === mark.entries) return { end, isSettled: true }
  if (!run.check || run.path !== 'plan' || refused(w)) return { end, isSettled: false }
  const blocks = document.children.slice(from, end)
  const parts = lostParts(w, blocks, mark)
  if (parts.length === 0 || !hasRoom(w, Math.max(w.work.spent - spent, w.work.chars - chars))) return { end, isSettled: false }
  const ranks = lossRanks(w, mark)
  const [isRead, isTaken] = withoutParts(w, parts, () => {
    const before = w.work.chars
    const isRead = readsBack(w, blocks, first && !w.blankFirst)
    w.work.spent += w.work.chars - before
    return [isRead, !isRead && writes > 1 && writeAgain(w, group, start, end, parts.length, writes - 1)]
  })
  if (isTaken) {
    for (const { node, field } of parts) lose(w, node, field)
    orderAs(w, mark, ranks)
  }
  return { end, isSettled: isRead || isTaken }
}

/**
 * Writes the group again from `start`. False, with the first write back, where the new one is not settled and reports more
 * beside the `lost` parts.
 */
function writeAgain(w: Writer, group: GroupWrite, start: EarlyState, end: number, lost: number, writes: number): boolean {
  const mark = start.losses
  const { stats } = group.run
  const { movedLosses = 0 } = stats
  const count = w.losses.entries.length
  const saved = saveGroup(w, end)
  const report = keepLosses(w, mark)
  restoreEarlyState(w, start)
  const again = writeSettled(w, group, writes)
  if (again.end === end && !refused(w) && (again.isSettled || w.losses.entries.length + lost <= count)) return true
  rollBackLosses(w, mark)
  report()
  restoreGroup(w, { ...saved, losses: markLosses(w) })
  stats.movedLosses = movedLosses
  return false
}
