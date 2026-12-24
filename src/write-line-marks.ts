// C2-A-069, C2-W-117, C2-W-124: each line of a line block is its own inline content, so a mark, a link or a note around a
// break inside a line reads back as text. That node and the break are the loss. The rest of the block reads back.
import { type DocumentNode, forEachSlot, isBreak, type LineBlockNode, type Node, writtenInlines } from './ast.ts'
import { pushAll } from './arrays.ts'
import { standIn } from './diagnostics.ts'
import { parseWritten } from './write-readback.ts'
import { holdsBreak, isUnmarked } from './write-split-lines.ts'
import { lose, type ReadbackWriter, type RepairWriter } from './write-state.ts'

type LossWriter = ReadbackWriter & RepairWriter

/** A text that a line changes on its own: a control character, half a surrogate pair or a blank at an edge. */
const CHANGED_ALONE = /[\p{Cc}\p{Cs}]|^[ \t]|[ \t]$/u

/** Whether the hard break `nodes[at]` in a mark is written as a bare line ending: no blank and no line start stands before it. */
function staysBare(nodes: readonly Node[], at: number): boolean {
  let last = at - 1
  while (isEmptyText(nodes[last])) last--
  const before = nodes[last]
  if (before === undefined || before.type === 'comment' || before.type === 'non_breaking_space' || isBreak(before)) return false
  if (before.type === 'text') return !/[ \t]$/u.test(before.value)
  return before.type !== 'small_caps' || staysBare(before.children, before.children.length)
}

function isEmptyText(node: Node | undefined): boolean {
  return node?.type === 'text' && node.value === ''
}

/**
 * The nodes of `nodes` that a break inside them ends, each before the breaks it holds that are not written. A hard break
 * keeps its backslash behind a blank and at a line start, so there only the mark around it is lost.
 */
function crossedNodes(nodes: readonly Node[], marked: boolean): Node[] {
  return nodes.flatMap((node, at): Node[] => {
    if (isBreak(node)) return marked && (node.type === 'soft_break' || staysBare(nodes, at)) ? [node] : []
    if (node.type === 'text' || node.type === 'comment') return []
    const unmarked = isUnmarked(node)
    const inside = crossedNodes(writtenInlines(node), marked || !unmarked)
    return !unmarked && holdsBreak(node) ? [node, ...inside] : inside
  })
}

function nodesBelow(root: Node): Node[] {
  const found: Node[] = []
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node)
    forEachSlot(node, (children) => pushAll(pending, children))
  }
  return found
}

function nodeKey(node: Node): string {
  return JSON.stringify(node, (name, value: unknown) => (name === 'pos' ? undefined : value))
}

/** How often each node stands below `root`. */
function nodeCounts(nodes: readonly Node[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const node of nodes) counts.set(nodeKey(node), (counts.get(nodeKey(node)) ?? 0) + 1)
  return counts
}

/** What the marks over a line end take in a document. */
class CrossedLines {
  /** The lost nodes. */
  readonly nodes = new Set<Node>()
  /** The other nodes of their line blocks that read back. */
  readonly kept = new Set<Node>()

  /** Adds the lost nodes of `block`, which reads back as `read`, or null where that is unknown. */
  add(block: LineBlockNode, read: Node | null): void {
    const crossed = block.children.map((line) => line.type === 'line' ? crossedNodes(line.children, false) : [])
    if (crossed.every((nodes) => nodes.length === 0)) return
    for (const node of crossed.flat()) this.nodes.add(node)
    this.kept.add(block)
    block.children.forEach((line, at) => {
      if (line.type !== 'line') return
      this.kept.add(line)
      if (crossed[at]!.length > 0) this.keepTexts(line)
    })
    this.keepRead(nodesBelow(block).filter((node) => !this.nodes.has(node)), nodeCounts(read === null ? [] : nodesBelow(read)))
  }

  /** The signs of a crossed mark join the text beside them, which is no loss of that text. */
  private keepTexts(line: Node): void {
    for (const node of nodesBelow(line)) if (node.type === 'text' && !CHANGED_ALONE.test(node.value)) this.kept.add(node)
  }

  private keepRead(nodes: readonly Node[], read: ReadonlyMap<string, number>): void {
    const written = nodeCounts(nodes)
    for (const node of nodes) if ((read.get(nodeKey(node)) ?? 0) >= written.get(nodeKey(node))!) this.kept.add(node)
  }
}

/** Puts the losses of each line that a mark crosses at the mark and its breaks, and takes those of nodes that read back. */
export function loseCrossedMarks(w: LossWriter, document: DocumentNode, source: string): void {
  const blocks = lineBlocks(document)
  if (!blocks.some((block) => block.children.some((line) => line.type === 'line' && crossedNodes(line.children, false).length > 0))) return
  const read = lineBlocks(parseWritten(w, source))
  const crossed = new CrossedLines()
  blocks.forEach((block, at) => crossed.add(block, read.length === blocks.length ? read[at]! : null))
  const { entries, nodes } = w.losses
  const kept = nodes.flatMap((node, at) => (node !== null && crossed.kept.has(standIn(node)) ? [] : [at]))
  w.losses.entries = kept.map((at) => entries[at]!)
  w.losses.nodes = kept.map((at) => nodes[at]!)
  for (const node of crossed.nodes) lose(w, node, null)
}

function lineBlocks(document: Node): LineBlockNode[] {
  return nodesBelow(document).filter((node) => node.type === 'line_block')
}
