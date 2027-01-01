// The cell grid of a table with span marks (C2-B-172 to C2-B-174, C2-A-093): where each cell starts, and the
// counts the marks give.
import type { TableCellNode, TableNode } from './ast-nodes.ts'
import { CoveredColumns } from './covered-columns.ts'

/** The fields of a cell that the grid reads and derives. */
export interface GridCell {
  readonly span?: TableCellNode['span']
  colspan?: number | undefined
  rowspan?: number | undefined
}

export interface GridRow<Cell extends GridCell> {
  readonly children: readonly Cell[]
}

export interface GridGroup<Cell extends GridCell> {
  readonly head: boolean
  readonly rows: readonly GridRow<Cell>[]
}

/**
 * The columns `from` to before `to` that a cell covers from the next row down to `lastRow`. The first cell that reaches
 * them there decides the span: a `^` spells it, otherwise it is imported.
 */
interface RowSpan {
  readonly from: number
  readonly to: number
  readonly lastRow: number
}

function count(value: number | undefined): number {
  return value !== undefined && value > 1 ? value : 1
}

/** Whether a cell of the table is a span mark. */
function hasMark(table: TableNode): boolean {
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
function markedColumns(cells: readonly GridCell[], at: number): number {
  let marked = 0
  while (cells[at + marked + 1]?.span === 'colspan') marked++
  return marked
}

/** A count reaches at most this column and each cell behind it takes one slot, so every column stays a safe integer. */
const LAST_COUNTED_COLUMN = Number.MAX_SAFE_INTEGER - 2 ** 32

/**
 * Places the cells of one group in a table without a grid, row by row from left to right: by their counts in a row
 * without span marks (C2-A-093), and by their index in a row with marks, where each cell holds one slot (C2-A-092).
 * The columns are kept as ranges, so the work does not grow with a count.
 */
export class CountedPlacement {
  private readonly covered = new CoveredColumns()
  private row = -1
  private column = 0
  private marked = false

  startRow(cells: readonly GridCell[]): void {
    this.row++
    this.column = 0
    this.marked = cells.some((cell) => cell.span !== undefined)
  }

  /** The column of the next cell of the row. */
  place(cell: GridCell): number {
    const from = this.marked ? this.column : this.covered.firstFree(this.column, this.row)
    const to = cell.span === undefined ? this.coverBelow(cell, from) : from + 1
    this.column = this.marked ? from + 1 : to
    return from
  }

  /** Covers the columns of a cell in the rows its count spans. Returns the first column behind them. */
  private coverBelow(cell: GridCell, from: number): number {
    const to = from + Math.max(1, Math.min(Math.floor(count(cell.colspan)), LAST_COUNTED_COLUMN - from))
    const rows = count(cell.rowspan)
    if (rows > 1) this.covered.cover(from, to, this.row + rows - 1)
    return to
  }
}

/**
 * With span marks in the tree every cell, a mark included, holds one slot, but a count that no mark spells, as an
 * import gives it, takes its slots (C2-A-093): a colspan with no `<` behind it, a rowspan with no `^` below it in the
 * next row. Only a table with a mark has a grid; without marks the counts alone place the cells.
 */
export class MarkedTableGrid<Cell extends GridCell = TableCellNode> {
  /** The rows of every group in order. */
  readonly rows: GridRow<Cell>[] = []
  /** Per row, the column each cell starts in; empty when every cell starts at its own index. */
  private readonly columns: number[][] = []
  /** Per row, its group. */
  private readonly groups: GridGroup<Cell>[] = []

  /** The cell lists have no holes. */
  constructor(groups: readonly GridGroup<Cell>[]) {
    for (const group of groups) {
      for (const row of group.rows) {
        this.rows.push(row)
        this.groups.push(group)
      }
    }
    if (!this.oneSlotEach()) this.placeRows()
  }

  static of(table: TableNode): MarkedTableGrid | undefined {
    if (!hasMark(table)) return undefined
    return new MarkedTableGrid(table.children.flatMap((group) => group.type === 'comment' ? [] : [
      { head: group.type === 'table_head', rows: group.children.filter((row) => row.type === 'table_row') },
    ]))
  }

  /** The column of the cell at `at` in row `r`. */
  column(r: number, at: number): number {
    return this.columns.length === 0 ? at : this.columns[r]?.[at] ?? at
  }

  /**
   * True when every count is one its marks spell, as in a parsed table: a colspan with a `<` behind it, a rowspan with a
   * `^` below it and the run of `<` of the cell behind that (C2-B-172). Then every cell holds one slot and starts at its own index.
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

  private spelled(cells: readonly Cell[], r: number, at: number): boolean {
    const cell = cells[at]
    if (cell === undefined || cell.span !== undefined) return true
    const colspan = count(cell.colspan)
    const rowspan = count(cell.rowspan)
    if (colspan === 1 && rowspan === 1) return true
    const marked = markedColumns(cells, at)
    if (rowspan === 1) return marked > 0
    const below = this.rows[r + 1]?.children ?? []
    return below[at]?.span === 'rowspan' && (colspan === 1 ? marked === 0 : marked > 0 && markedColumns(below, at) === marked)
  }

  /** The cells of the head rows, each with its column. */
  headCells(): [Cell, number][] {
    const out: [Cell, number][] = []
    for (let r = 0; r < this.rows.length; r++) {
      if (this.groups[r]?.head !== true) continue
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
    for (const cover of this.covers()) cover.writeCounts()
  }

  /** C2-A-162: per row, the counts marks give by cell index; every other count above 1 is imported. */
  spelledCounts(): Map<number, SpelledCounts>[] {
    const spelled = this.rows.map(() => new Map<number, SpelledCounts>())
    for (const cover of this.covers()) {
      if (cover.joinedColumns || cover.joinedRows) spelled[cover.row]?.set(cover.at, cover.spelled())
    }
    return spelled
  }

  /** The cells that no mark joins to another one, with the rows and columns their marks give them. */
  private covers(): Cover[] {
    const covers: Cover[] = []
    let above: SpanOwners | undefined
    for (let r = 0; r < this.rows.length; r++) {
      const here = new SpanOwners(covers)
      const cells = this.rows[r]?.children ?? []
      const reach = r > 0 && this.groups[r - 1] === this.groups[r] ? above : undefined
      cells.forEach((cell, at) => here.add(new Cover(cell, r, this.column(r, at), at), cells, reach))
      above = here
    }
    return covers
  }

  private placeRows(): void {
    const cellCount = this.rows.reduce((sum, row) => sum + row.children.length, 0)
    const placement: Placement = {
      covered: new CoveredColumns(), limit: Number.MAX_SAFE_INTEGER - 2 * cellCount, waiting: [],
    }
    this.rows.forEach(({ children }, r) => {
      const row = new RowPlacement(r, placement)
      this.columns.push(children.map((_, at) => row.place(children, at)))
      row.finish()
    })
  }
}

/** What the rows placed so far leave to the next one. */
interface Placement {
  readonly covered: CoveredColumns
  /** A count reaches at most this column, and a cell behind it takes one slot: every column stays a safe integer. */
  readonly limit: number
  /** The row spans of the last row, by column, which the next one decides. */
  waiting: readonly RowSpan[]
}

/** Places the cells of one row from left to right, past the columns that cells above cover. */
class RowPlacement {
  private readonly row: number
  private readonly placement: Placement
  private readonly above: readonly RowSpan[]
  /** The index of the first span above that the row has not reached. */
  private next = 0
  /** Spans whose first column a wide cell of this row took: they cover the rows below only. */
  private readonly passed: RowSpan[] = []
  private readonly own: RowSpan[] = []
  private column = 0

  constructor(row: number, placement: Placement) {
    this.row = row
    this.placement = placement
    this.above = placement.waiting
  }

  /** The column of the cell at `at`. A `<` behind it spells its colspan, so it takes one slot. */
  place(cells: readonly GridCell[], at: number): number {
    const { span, colspan, rowspan } = cells[at] ?? {}
    const from = this.free(cells, at)
    if (span !== undefined || (colspan === undefined && rowspan === undefined)) {
      this.column = from + 1
      return from
    }
    const marked = markedColumns(cells, at)
    const width = marked > 0 ? 1 : Math.max(1, Math.min(Math.floor(count(colspan)), this.placement.limit - from))
    const rows = count(rowspan)
    if (rows > 1) this.own.push({ from, to: from + (marked > 0 ? marked + 1 : width), lastRow: this.row + rows - 1 })
    this.column = from + width
    return from
  }

  /** Call it behind the last cell. */
  finish(): void {
    for (const span of this.passed) this.cover(span, span.from)
    for (const span of this.above.slice(this.next)) this.cover(span, span.from)
    this.placement.waiting = this.own
  }

  private cover({ to, lastRow }: RowSpan, from: number): void {
    this.placement.covered.cover(from, to, lastRow)
  }

  /** The first free column for the cell at `at`. */
  private free(cells: readonly GridCell[], at: number): number {
    for (;;) {
      this.column = this.placement.covered.firstFree(this.column, this.row)
      let above = this.above[this.next]
      for (; above !== undefined && above.from < this.column; above = this.above[++this.next]) this.passed.push(above)
      if (above?.from !== this.column) return this.column
      this.next++
      if (cells[at]?.span === 'rowspan') {
        // The mark itself holds the first column, and the run of `<` that joins with it (C2-B-172) the other ones.
        const isWhole = markedColumns(cells, at) === above.to - above.from - 1
        this.cover(above, isWhole ? above.to : above.from + 1)
        return this.column
      }
      this.cover(above, above.from)
    }
  }
}

/** The counts of a cell that marks give. */
export interface SpelledCounts {
  readonly colspan: boolean
  readonly rowspan: boolean
}

/** The counts that the marks of a table give, read when a count of its cells is first asked for. */
export class SpelledCells {
  private readonly table: TableNode
  private cells: Map<object, SpelledCounts> | null | undefined

  constructor(table: TableNode) {
    this.table = table
  }

  /** Whether a mark gives the count `name` of `cell`, or it is 1 and needs none. False in a table without marks. */
  gives(cell: GridCell, name: 'colspan' | 'rowspan'): boolean {
    this.cells ??= this.read()
    return this.cells !== null && (cell[name] === 1 || this.cells.get(cell)?.[name] === true)
  }

  /** By cell; of a cell that stands in two places, the counts marks give in both. */
  private read(): Map<object, SpelledCounts> | null {
    const grid = MarkedTableGrid.of(this.table)
    if (grid === undefined) return null
    const counts = grid.spelledCounts()
    const cells = new Map<object, SpelledCounts>()
    grid.rows.forEach((row, r) => row.children.forEach((cell, at) => {
      const here = counts[r]?.get(at)
      const known = cells.get(cell) ?? here
      cells.set(cell, {
        colspan: here?.colspan === true && known?.colspan === true,
        rowspan: here?.rowspan === true && known?.rowspan === true,
      })
    }))
    return cells
  }
}

/** A covering cell: the last row and column it reaches, and the axes in which a mark joins it. */
class Cover {
  readonly cell: GridCell
  readonly row: number
  readonly column: number
  /** Its index in the row. */
  readonly at: number
  lastRow: number
  lastColumn: number
  joinedRows = false
  joinedColumns = false

  constructor(cell: GridCell, row: number, column: number, at: number) {
    this.cell = cell
    this.row = row
    this.column = column
    this.at = at
    this.lastRow = row
    this.lastColumn = column
  }

  /** The columns the cell spans: those its marks join, or else its imported count. */
  width(): number {
    return this.joinedColumns ? this.lastColumn - this.column + 1 : count(this.cell.colspan)
  }

  /** A count its marks contradict, as marks added below an imported span can, is not theirs. */
  spelled(): SpelledCounts {
    const { colspan, rowspan } = this.cell
    return {
      colspan: this.joinedColumns && (colspan === undefined || colspan === this.lastColumn - this.column + 1),
      rowspan: this.joinedRows && (rowspan === undefined || rowspan === this.lastRow - this.row + 1),
    }
  }

  writeCounts(): void {
    const cell = this.cell
    if (this.joinedColumns || cell.colspan === undefined) setCount(cell, 'colspan', this.lastColumn - this.column + 1)
    if (this.joinedRows || cell.rowspan === undefined) setCount(cell, 'rowspan', this.lastRow - this.row + 1)
  }
}

/** The covering cell of each column of one row, and the columns a `^` joined. */
class SpanOwners {
  readonly owner = new Map<number, Cover>()
  readonly rowJoined = new Set<number>()
  /** The column behind the run of `<` marks that joins with the last `^` (C2-B-172). */
  private runEnd = 0
  private readonly covers: Cover[]

  /** `covers` takes each covering cell of the row. */
  constructor(covers: Cover[]) {
    this.covers = covers
  }

  /** `cells` is the row of the cell `own`. */
  add(own: Cover, cells: readonly GridCell[], above: SpanOwners | undefined): void {
    const { cell, column: c, row: r } = own
    const cover = this.joined(own, cells, above)
    if (cover === undefined) {
      this.owner.set(c, own)
      this.covers.push(own)
      return
    }
    if (cell.span === 'rowspan') {
      cover.lastRow = Math.max(cover.lastRow, r)
      cover.joinedRows = true
      this.rowJoined.add(c)
      this.runEnd = c + cover.width()
    } else if (this.rowJoined.has(c - 1)) this.rowJoined.add(c)
    else {
      cover.lastColumn = Math.max(cover.lastColumn, c)
      cover.joinedColumns = true
    }
    this.owner.set(c, cover)
  }

  /**
   * C2-B-172: the cell a mark joins. A `<` joins nothing when the cell to its left is covered by a row span from above,
   * a `^` nothing in the first row of its group (C2-B-174). Below a cell of several columns a `^` joins only in the first
   * one and with a run of `<` for exactly the other ones, which joins the same cell.
   */
  private joined({ cell, column: c, at }: Cover, cells: readonly GridCell[], above: SpanOwners | undefined): Cover | undefined {
    if (cell.span === undefined) return undefined
    if (cell.span === 'colspan') return this.rowJoined.has(c - 1) && c >= this.runEnd ? undefined : this.owner.get(c - 1)
    const cover = above?.owner.get(c)
    if (cover === undefined || cover.width() === 1) return cover
    return cover.column === c && markedColumns(cells, at) === cover.width() - 1 ? cover : undefined
  }
}

function setCount(cell: GridCell, field: 'colspan' | 'rowspan', n: number): void {
  if (n > 1) {
    if (cell[field] !== n) cell[field] = n
  } else if (cell[field] !== undefined) delete cell[field]
}
