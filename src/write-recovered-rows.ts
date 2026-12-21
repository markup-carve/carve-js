// Pick a verified subset of the source layout when normalization cannot join every row.
import { childNodes, type Node, type TableCellNode, type TableNode, type TableRowNode, type TextNode } from './ast.ts'
import type { Writer, WriterFacts } from './write-state.ts'

/** C2-L-013: a row with disjoint cell content needs its fragment grid even for newly formed cells.
 * A contiguous cell formed below an otherwise empty continuation keeps its existing single-piece spelling. */
export function hasSplitCells(w: Writer, row: TableRowNode, facts: ReadonlyMap<Node, WriterFacts> | null = w.facts): boolean {
  if (!w.authoredLeaves.size || !w.authored) return false
  const start = facts?.get(row)?.startOffset
  if (start === undefined) return false
  const end = w.authored.indexOf(10, start)
  return row.children.some(cell => {
    const entry = facts?.get(cell)
    if (!entry?.wraps?.length || entry.startOffset === undefined) return false
    return entry.startOffset < end || entry.wraps.length > 1
  })
}

/** C2-W-127: a failed join retains the row's physical layout, including fragments in covered rows.
 * Other rows still use the normalized join and its escape choices. */
export class RecoveredRows {
  private readonly facts: ReadonlyMap<Node, WriterFacts>
  private readonly points: Writer['wrapPoints']
  private readonly starts: Writer['wrapStarts']
  private readonly escapes: Writer['escapes']
  private readonly selected = new Map<Node, WriterFacts>()
  private readonly wrapPoints = new Map<TextNode, number[]>()
  private readonly wrapStarts = new Set<Node>()

  constructor(w: Writer, facts: ReadonlyMap<Node, WriterFacts>) {
    this.facts = facts
    this.points = w.wrapPoints
    this.starts = w.wrapStarts
    this.escapes = w.escapes
  }

  select(w: Writer, nodes: readonly Node[], matching: ReadonlyMap<Node, Node>): boolean {
    for (const node of nodes) if (node.type === 'table') this.table(w, node, matching)
    if (!this.selected.size || this.selected.size === this.facts.size) return false
    w.facts = this.selected
    w.wrapPoints = this.wrapPoints
    w.wrapStarts = this.wrapStarts
    return true
  }

  private table(w: Writer, table: TableNode, matching: ReadonlyMap<Node, Node>): void {
    const rows = table.children.flatMap(group => group.type === 'comment' ? [] :
      group.children.filter(row => row.type === 'table_row'))
    const required = new Set(rows.filter(row => row.children.some(cell =>
      this.facts.has(cell) && cell.children.some(leaf => !matching.has(leaf)))))
    if (!required.size) return
    for (const [at, row] of rows.entries()) {
      if (!required.has(row) && !this.firstFragment(w, row)) continue
      for (const cell of row.children) this.keepCell(w, cell, rows, at)
    }
  }

  private keepCell(w: Writer, cell: TableCellNode, rows: readonly TableRowNode[], at: number): void {
    const facts = this.facts.get(cell)
    if (!facts?.wraps) return
    this.selected.set(cell, facts)
    for (const wrap of facts.wraps) this.destination(rows[at + (wrap.row ?? 0)])
    this.keepSpelling(w, cell)
  }

  /** C2-L-020: a first fragment in an empty cell records a start, without a joining space. */
  private firstFragment(w: Writer, row: TableRowNode): boolean {
    const split = hasSplitCells(w, row, this.facts)
    return row.children.some(cell => {
      // A contiguous authored cell already emitted on the main line has no continuation left to keep.
      if (!split && cell.children.some(leaf => w.authoredLeaves.has(leaf))) return false
      return this.facts.get(cell)?.wraps?.some(wrap => wrap.offset === 0 && wrap.path.endsWith('/children/0'))
    })
  }

  private destination(row: TableRowNode | undefined): void {
    if (!row) return
    const facts = this.facts.get(row)
    if (facts) this.selected.set(row, facts)
  }

  private keepSpelling(w: Writer, cell: Node): void {
    const pending = [...childNodes(cell)]
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (this.starts?.has(node)) this.wrapStarts.add(node)
      if (node.type === 'text') this.keepText(w, node)
      else for (const child of childNodes(node)) pending.push(child)
    }
  }

  private keepText(w: Writer, node: TextNode): void {
    const offsets = this.points?.get(node)
    if (offsets) this.wrapPoints.set(node, offsets)
    const escapes = this.escapes.get(node)
    if (escapes) w.escapes.set(node, escapes)
    else w.escapes.delete(node)
  }
}
