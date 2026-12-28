// C2-W-145: a column span that no mark cell of the tree gives is written as at most 1,000 columns, so that a small tree
// gives no source that grows with the count. The cells hold the cut count from the write of their table to the end of the
// write. A step outside of that lays out its rows with `write-spans.ts`, which has the same limit.
import type { DocumentNode, Node, TableCellNode, TableNode, TableRowNode } from './ast.ts'
import { eachBlock, markedColumns, WRITTEN_COLSPAN } from './write-spans.ts'
import { lose, type Writer } from './write-state.ts'

/** Whether the count of `node` can be past the limit. Marks behind it can still give the count. */
export function isWideCell(node: Node): node is TableCellNode & { colspan: number } {
  return node.type === 'table_cell' && node.colspan !== undefined && node.colspan > WRITTEN_COLSPAN
}

/** The cells of a tree whose count is past the limit, with the counts that the tree gives them. */
export class SpanCuts {
  private readonly counts = new Map<TableCellNode, number>()

  /** Cuts the counts of `table`, once the write comes to it. */
  cut(table: TableNode): void {
    for (const group of table.children) {
      if (group.type === 'comment') continue
      for (const row of group.children) if (row.type === 'table_row') this.cutRow(row)
    }
  }

  private cutRow({ children }: TableRowNode): void {
    children.forEach((cell, at) => {
      if (!isWideCell(cell) || cell.span !== undefined || markedColumns(children, at, cell.colspan)) return
      this.counts.set(cell, cell.colspan)
      cell.colspan = WRITTEN_COLSPAN
    })
  }

  has(node: Node): boolean {
    return node.type === 'table_cell' && this.counts.has(node)
  }

  get size(): number {
    return this.counts.size
  }

  /** Runs `action`, which cuts counts, and gives the tree its own ones back. */
  restoreAfter<T>(action: () => T): T {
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
