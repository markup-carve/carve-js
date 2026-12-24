// C2-A-069, C2-W-117, C2-W-124: each line of a line block is its own inline content, so a mark, a link or a note around a
// break inside a line reads back as text. That node and the break are the loss. The rest of the block reads back.
import { type DocumentNode, forEachSlot, type LineBlockNode, type LineNode, type Node, writtenInlines } from './ast.ts'
import { pushAll } from './arrays.ts'
import { standIn } from './diagnostics.ts'
import { parseWritten } from './write-readback.ts'
import { endsLine, isUnmarked } from './write-split-lines.ts'
import { lose, type ReadbackWriter, type RepairWriter } from './write-state.ts'

type LossWriter = ReadbackWriter & RepairWriter

/** A text that a line changes on its own: a control character, half a surrogate pair or a blank at an edge. */
const CHANGED_ALONE = /[\p{Cc}\p{Cs}]|^[ \t]|[ \t]$/u

/** The nodes of `nodes` that a break inside them ends, each before the breaks it holds. */
function crossedNodes(nodes: readonly Node[], marked: boolean): Node[] {
  return nodes.flatMap((node, at): Node[] => {
    if (node.type === 'soft_break' || endsLine(nodes, at)) return marked ? [node] : []
    if (node.type === 'text' || node.type === 'comment') return []
    const unmarked = isUnmarked(node)
    const inside = crossedNodes(writtenInlines(node), marked || !unmarked)
    return inside.length > 0 && !unmarked ? [node, ...inside] : inside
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

/** What the marks over a line end take in a document. */
class CrossedLines {
  /** The lost nodes. */
  readonly nodes: Node[] = []
  /** The texts of the lines that hold a lost node. */
  readonly texts = new Set<Node>()
  /** Every node of the line blocks with such a line. */
  readonly places = new Set<Node>()

  add(block: LineBlockNode): void {
    const before = this.nodes.length
    for (const line of block.children) if (line.type === 'line') this.addLine(line)
    if (this.nodes.length > before) for (const node of nodesBelow(block)) this.places.add(node)
  }

  private addLine(line: LineNode): void {
    const crossed = crossedNodes(line.children, false)
    if (crossed.length === 0) return
    pushAll(this.nodes, crossed)
    for (const node of nodesBelow(line)) if (node.type === 'text') this.texts.add(node)
  }
}

/** Puts the losses of each line that a mark crosses at the mark and its breaks, and takes those of nodes that read back. */
export function loseCrossedMarks(w: LossWriter, document: DocumentNode, source: string): void {
  const crossed = new CrossedLines()
  for (const block of nodesBelow(document)) if (block.type === 'line_block') crossed.add(block)
  if (crossed.nodes.length === 0) return
  const read = new Set(nodesBelow(parseWritten(w, source)).map(nodeKey))
  const lost = new Set(crossed.nodes)
  const readsBack = (node: Node): boolean => {
    if (!crossed.places.has(node) || lost.has(node)) return false
    if (node.type === 'line_block' || node.type === 'line') return true
    return read.has(nodeKey(node)) || (crossed.texts.has(node) && node.type === 'text' && !CHANGED_ALONE.test(node.value))
  }
  const { entries, nodes } = w.losses
  const kept = nodes.flatMap((node, at) => (node !== null && readsBack(standIn(node)) ? [] : [at]))
  w.losses.entries = kept.map((at) => entries[at]!)
  w.losses.nodes = kept.map((at) => nodes[at]!)
  for (const node of crossed.nodes) lose(w, node, null)
}
