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
  private readonly reported: ReadonlySet<Node | null>
  private readonly read: (at: number) => Node | null

  /** `reported` holds the nodes with a loss. `read` gives what a line block reads back as, or null where that is unknown. */
  constructor(reported: ReadonlySet<Node | null>, read: (at: number) => Node | null) {
    this.reported = reported
    this.read = read
  }

  /** Adds the lost nodes of `block`, the line block `at` of the document. */
  add(block: LineBlockNode, at: number): void {
    const crossed = block.children.map((line) => line.type === 'line' ? crossedNodes(line.children, false) : [])
    if (crossed.every((nodes) => nodes.length === 0)) return
    for (const nodes of crossed) for (const node of nodes) this.nodes.add(node)
    this.kept.add(block)
    block.children.forEach((line, index) => {
      if (line.type !== 'line') return
      this.kept.add(line)
      if ((crossed[index] ?? []).length > 0) this.keepTexts(line)
    })
    const others = nodesBelow(block).filter((node) => !this.nodes.has(node))
    if (others.some((node) => this.reported.has(node) && !this.kept.has(node))) this.keepRead(others, this.read(at))
  }

  /** The signs of a crossed mark join the text beside them, which is no loss of that text. */
  private keepTexts(line: Node): void {
    for (const node of nodesBelow(line)) if (node.type === 'text' && !CHANGED_ALONE.test(node.value)) this.kept.add(node)
  }

  private keepRead(nodes: readonly Node[], block: Node | null): void {
    if (block === null) return
    const read = nodeCounts(nodesBelow(block))
    const written = nodeCounts(nodes)
    for (const node of nodes) if ((read.get(nodeKey(node)) ?? 0) >= (written.get(nodeKey(node)) ?? 0)) this.kept.add(node)
  }
}

/** Puts the losses of each line that a mark crosses at the mark and its breaks, and takes those of nodes that read back. */
export function loseCrossedMarks(w: LossWriter, document: DocumentNode, source: string): void {
  const blocks = lineBlocks(document)
  let read: LineBlockNode[] | undefined
  const { entries, nodes } = w.losses
  const crossed = new CrossedLines(new Set(nodes.map((node) => node === null ? null : standIn(node))), (at) => {
    read ??= lineBlocks(parseWritten(w, source))
    return read.length === blocks.length ? read[at] ?? null : null
  })
  blocks.forEach((block, at) => { crossed.add(block, at) })
  if (crossed.nodes.size === 0) return
  const stays = nodes.map((node) => node === null || !crossed.kept.has(standIn(node)))
  w.losses.entries = entries.filter((_, at) => stays[at])
  w.losses.nodes = nodes.filter((_, at) => stays[at])
  for (const node of crossed.nodes) lose(w, node, null)
}

function lineBlocks(document: Node): LineBlockNode[] {
  return nodesBelow(document).filter((node) => node.type === 'line_block')
}
