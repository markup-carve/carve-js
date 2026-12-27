// C2-W-145: a column span that no mark cell of the tree gives is written as at most 1,000 columns, so that a small tree
// gives no source that grows with the count. The cells hold the cut count while one write runs, before any step reads it.
import type { DocumentNode, Node, TableCellNode, TableRowNode } from './ast.ts'
import { eachBlock, markedColumns, WRITTEN_COLSPAN } from './write-spans.ts'
import { lose, type Writer } from './write-state.ts'

/** Whether the count of `node` can be past the limit. Marks behind it can still give the count. */
export function isWideCell(node: Node): node is TableCellNode & { colspan: number } {
  return node.type === 'table_cell' && node.colspan !== undefined && node.colspan > WRITTEN_COLSPAN
}

/** The cells of a tree whose count is past the limit, with the counts that the tree gives them. */
export class SpanCuts {
  private readonly counts = new Map<TableCellNode, number>()

  constructor(document: DocumentNode) {
    // The writer adds no marks to a document made of prose leaves either (write.ts).
    if (document.children.every(({ type }) => type === 'paragraph' || type === 'heading')) return
    eachBlock(document, (node) => { if (node.type === 'table_row') this.read(node) })
  }

  private read({ children }: TableRowNode): void {
    children.forEach((cell, at) => {
      if (isWideCell(cell) && cell.span === undefined && !markedColumns(children, at, cell.colspan)) this.counts.set(cell, cell.colspan)
    })
  }

  has(node: Node): boolean {
    return node.type === 'table_cell' && this.counts.has(node)
  }

  get size(): number {
    return this.counts.size
  }

  /** Runs `action` on the tree with the cut counts. */
  whileCut<T>(action: () => T): T {
    if (this.size === 0) return action()
    for (const cell of this.counts.keys()) cell.colspan = WRITTEN_COLSPAN
    try {
      return action()
    } finally {
      for (const [cell, count] of this.counts) cell.colspan = count
    }
  }

  /** Runs `action`, a part of a write, with the supplied counts in `node`. */
  whileSupplied<T>(node: Node, action: () => T): T {
    if (this.size === 0) return action()
    const cells: TableCellNode[] = []
    eachBlock(node, (below) => { if (below.type === 'table_cell' && this.counts.has(below)) cells.push(below) })
    for (const cell of cells) cell.colspan = this.counts.get(cell) ?? WRITTEN_COLSPAN
    try {
      return action()
    } finally {
      for (const cell of cells) cell.colspan = WRITTEN_COLSPAN
    }
  }
}

/** C2-W-117: reports each cut count that the source of `document` holds. `childrenOf` gives what the source holds of a node. */
export function loseSpanCuts(w: Writer, document: DocumentNode, childrenOf: (node: Node) => readonly Node[]): void {
  const cuts = w.spanCuts
  if (cuts === null || cuts.size === 0) return
  const { losses } = w
  const before = losses.entries.length
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (cuts.has(node)) lose(w, node, 'colspan')
    for (const child of childrenOf(node)) pending.push(child)
  }
  // The losses of one node keep this order. The checks of the write can have named another field of the cell by now.
  losses.entries = [...losses.entries.slice(before), ...losses.entries.slice(0, before)]
  losses.nodes = [...losses.nodes.slice(before), ...losses.nodes.slice(0, before)]
}
