// The cell grid of a table with span marks (C2-B-172 to C2-B-174, C2-A-093): where each cell starts, and the
// counts the marks give.
import type { TableBodyNode, TableCellNode, TableFootNode, TableHeadNode, TableNode, TableRowNode } from './ast-nodes.ts'

type TableGroupNode = TableHeadNode | TableBodyNode | TableFootNode

/** A row span whose cell waits for the first row below: a `^` there spells it, otherwise it is imported. */
interface PendingSpan {
  column: number
  row: number
  rows: number
  /** The columns the cell spans in the rows below. */
  width: number
}

function count(value: number | undefined): number {
  return value !== undefined && value > 1 ? value : 1
}

/** Whether a cell of the table is a span mark. */
export function hasMark(table: TableNode): boolean {
  for (const group of table.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      for (const cell of row.children) if (cell.span !== undefined) return true
    }
  }
  return false
}

/** The columns a `<` run behind cell `at` spells. */
function markedColumns(cells: readonly TableCellNode[], at: number): number {
  let marked = 0
  while (cells[at + marked + 1]?.span === 'colspan') marked++
  return marked
}

/**
 * In a table without span marks (C2-A-093), moves `column` past the slots a row span from above still covers and uses
 * up one row of each. Returns the column the next cell starts in.
 */
export function skipCovered(covered: number[], column: number): number {
  let at = column
  for (let left = covered[at] ?? 0; left > 0; left = covered[at] ?? 0) covered[at++] = left - 1
  return at
}

/** Uses up one row of each span right of `column`, which no cell of the row reached; an empty row reaches none. */
export function ageCovered(covered: number[], column: number): void {
  for (let at = column; at < covered.length; at++) {
    const left = covered[at] ?? 0
    if (left > 0) covered[at] = left - 1
  }
}

/** Records that the cell starting at `column` spans its rows below in each of its columns. */
export function coverBelow(covered: number[], cell: TableCellNode, column: number): number {
  const colspan = cell.colspan ?? 1
  for (let more = 0; more < colspan; more++) covered[column + more] = (cell.rowspan ?? 1) - 1
  return column + colspan
}

/**
 * With span marks in the tree every cell, a mark included, holds one slot, but a count that no mark spells, as an
 * import gives it, takes its slots (C2-A-093): a colspan with no `<` behind it, a rowspan with no `^` below it in the
 * next row. Only a table with a mark has a grid; without marks the counts alone place the cells.
 */
export class MarkedTableGrid {
  /** The rows of every group in order. */
  readonly rows: TableRowNode[] = []
  /** Per row, the column each cell starts in; empty when every cell starts at its own index. */
  private readonly columns: number[][] = []
  private readonly groups: TableGroupNode[] = []
  private readonly taken: boolean[][] = []
  private pending: PendingSpan[] = []

  static of(table: TableNode): MarkedTableGrid | undefined {
    if (!hasMark(table)) return undefined
    const grid = new MarkedTableGrid()
    for (const group of table.children) {
      if (group.type === 'comment') continue
      for (const row of group.children) {
        if (row.type !== 'table_row') continue
        grid.rows.push(row)
        grid.groups.push(group)
      }
    }
    if (!grid.oneSlotEach()) for (let r = 0; r < grid.rows.length; r++) grid.placeRow(r)
    return grid
  }

  /** The column of the cell at `at` in row `r`. */
  column(r: number, at: number): number {
    return this.columns.length === 0 ? at : this.columns[r]?.[at] ?? at
  }

  /**
   * True when every count is one its marks spell, as in a parsed table: a colspan with a `<` behind it, a rowspan of a
   * cell one column wide with a `^` below it. Then every cell holds one slot and starts at its own index.
   */
  private oneSlotEach(): boolean {
    for (let r = 0; r < this.rows.length; r++) {
      const cells = this.rows[r]?.children ?? []
      for (let at = 0; at < cells.length; at++) {
        if (!this.spelled(cells, r, at)) return false
      }
    }
    return true
  }

  private spelled(cells: readonly TableCellNode[], r: number, at: number): boolean {
    const cell = cells[at]
    if (cell === undefined || cell.span !== undefined) return true
    const colspan = count(cell.colspan)
    const rowspan = count(cell.rowspan)
    if (colspan === 1 && rowspan === 1) return true
    const marked = markedColumns(cells, at)
    if (rowspan === 1) return marked > 0
    return colspan === 1 && marked === 0 && this.rows[r + 1]?.children[at]?.span === 'rowspan'
  }

  /** The cells of the head rows, each with its column. */
  headCells(): [TableCellNode, number][] {
    const out: [TableCellNode, number][] = []
    for (let r = 0; r < this.rows.length; r++) {
      if (this.groups[r]?.type !== 'table_head') continue
      const cells = this.rows[r]?.children ?? []
      cells.forEach((cell, at) => out.push([cell, this.column(r, at)]))
    }
    return out
  }

  /**
   * C2-A-135: a count that marks give is a result and is derived again; a count on a cell that no mark joins in that
   * axis is an imported span and stays (C2-A-093). A mark joins only within its group and under the limits of C2-B-172.
   */
  deriveSpans(): void {
    let above: SpanOwners | undefined
    for (let r = 0; r < this.rows.length; r++) {
      const here = new SpanOwners()
      const cells = this.rows[r]?.children ?? []
      const reach = r > 0 && this.groups[r - 1] === this.groups[r] ? above : undefined
      cells.forEach((cell, at) => here.add(cell, this.column(r, at), r, reach))
      above = here
    }
  }

  private placeRow(r: number): void {
    const cells = this.rows[r]?.children ?? []
    const columns: number[] = []
    this.columns.push(columns)
    let c = 0
    for (let at = 0; at < cells.length; at++) {
      const cell = cells[at]
      if (cell === undefined) continue
      c = this.free(r, c, cell)
      columns.push(c)
      if (cell.colspan === undefined && cell.rowspan === undefined) this.take(r, c++)
      else c = this.placeCounted(cell, cells, at, r, c)
    }
    if (this.pending.length > 0) this.settlePending(r)
  }

  /** A span that no cell of the first row below reached has no `^` that spells it. */
  private settlePending(r: number): void {
    const left: PendingSpan[] = []
    for (const held of this.pending) {
      if (held.row < r) this.takeImported(held, r)
      else left.push(held)
    }
    this.pending = left
  }

  /** Places a cell with a count; a `<` behind it spells its colspan, so it takes one slot. Returns the next column. */
  private placeCounted(cell: TableCellNode, cells: readonly TableCellNode[], at: number, r: number, c: number): number {
    if (cell.span !== undefined) {
      this.take(r, c)
      return c + 1
    }
    const marked = markedColumns(cells, at)
    const cols = marked > 0 ? 1 : count(cell.colspan)
    const rows = count(cell.rowspan)
    if (rows > 1) this.pending.push({ column: c, row: r, rows, width: marked > 0 ? marked + 1 : cols })
    for (let more = 0; more < cols; more++) this.take(r, c + more)
    return c + cols
  }

  /**
   * The first free column from `c`. A row span waiting at a column is decided by the first cell that reaches it:
   * a `^` there spells it, otherwise it is imported and takes its slots.
   */
  private free(r: number, from: number, next: TableCellNode): number {
    let c = from
    for (;;) {
      while (this.taken[r]?.[c] === true) c++
      const at = this.pending.length === 0 ? -1 : this.pending.findIndex((span) => span.column === c && span.row < r)
      if (at < 0) return c
      const [span] = this.pending.splice(at, 1)
      if (span === undefined) return c
      if (next.span === 'rowspan') {
        this.takeSpelled(span, r)
        return c
      }
      this.takeImported(span, r)
    }
  }

  /** The `^` cells hold the first column; the other columns of the cell stay taken in the rows it spans. */
  private takeSpelled(span: PendingSpan, r: number): void {
    for (let row = r; row < span.row + span.rows; row++) {
      for (let more = 1; more < span.width; more++) this.take(row, span.column + more)
    }
  }

  /** A row span that no `^` spells takes its slots from row `r` down. */
  private takeImported(span: PendingSpan, r: number): void {
    for (let row = r; row < span.row + span.rows; row++) {
      for (let more = 0; more < span.width; more++) this.take(row, span.column + more)
    }
  }

  private take(r: number, c: number): void {
    (this.taken[r] ??= [])[c] = true
  }
}

/** A covering cell: the last row and column it reaches, and the axes in which a mark joins it. */
class Cover {
  readonly cell: TableCellNode
  readonly row: number
  readonly column: number
  lastRow: number
  lastColumn: number
  joinedRows = false
  joinedColumns = false

  constructor(cell: TableCellNode, row: number, column: number) {
    this.cell = cell
    this.row = row
    this.column = column
    this.lastRow = row
    this.lastColumn = column
  }

  /** The columns the cell spans: those its marks join, or else its imported count. */
  width(): number {
    return this.joinedColumns ? this.lastColumn - this.column + 1 : count(this.cell.colspan)
  }

  writeCounts(): void {
    const cell = this.cell
    if (this.joinedColumns || cell.colspan === undefined) setCount(cell, 'colspan', this.lastColumn - this.column + 1)
    if (this.joinedRows || cell.rowspan === undefined) setCount(cell, 'rowspan', this.lastRow - this.row + 1)
  }
}

/** The covering cell of each column of one row, and the columns a `^` joined. */
class SpanOwners {
  readonly owner: (Cover | undefined)[] = []
  readonly rowJoined: boolean[] = []

  add(cell: TableCellNode, c: number, r: number, above: SpanOwners | undefined): void {
    const cover = this.joined(cell, c, above)
    if (cover === undefined) {
      const own = new Cover(cell, r, c)
      this.owner[c] = own
      own.writeCounts()
      return
    }
    if (cell.span === 'rowspan') {
      cover.lastRow = Math.max(cover.lastRow, r)
      cover.joinedRows = true
      this.rowJoined[c] = true
    } else {
      cover.lastColumn = Math.max(cover.lastColumn, c)
      cover.joinedColumns = true
    }
    cover.writeCounts()
    this.owner[c] = cover
  }

  /**
   * C2-B-172: the cell a mark joins. A `<` joins nothing when the cell to its left is covered by a row span from above,
   * a `^` nothing in the first row of its group (C2-B-174) or below a cell that spans more than one column.
   */
  private joined(cell: TableCellNode, c: number, above: SpanOwners | undefined): Cover | undefined {
    if (cell.span === undefined) return undefined
    if (cell.span === 'colspan') return this.rowJoined[c - 1] === true ? undefined : this.owner[c - 1]
    const cover = above?.owner[c]
    return cover === undefined || cover.width() > 1 ? undefined : cover
  }
}

function setCount(cell: TableCellNode, field: 'colspan' | 'rowspan', n: number): void {
  if (n > 1) {
    if (cell[field] !== n) cell[field] = n
  } else if (cell[field] !== undefined) delete cell[field]
}
