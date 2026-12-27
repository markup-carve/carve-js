// C2-W-145: a span count that no mark cell covers, as an import or a bridge gives it (C2-A-093), is
// written with the marks a parse reads back as that count. Marks the tree already holds stay as they
// are. The rows hold the added mark cells while the writer runs and get their own cells back after it.
import { treeKey } from './ast-json.ts'
import { forEachSlot, INLINE_PARENTS, type Node, type TableCellNode, type TableNode, type TableRowNode } from './ast.ts'
import { CELL_PIPE } from './write-tables.ts'

const INLINE_ONLY: ReadonlySet<string> = new Set(INLINE_PARENTS)

export interface SpanMarks {
  /** The covering cell of each added mark, which a loss on the mark is reported at. */
  covering: Map<Node, TableCellNode>
  /** The cells whose row span has no spelling, as they also span more than one column. */
  unspelled: TableCellNode[]
  restore: () => void
}

/** A row span from above that holds a column: its cell, the rows it still takes, its width, and whether the tree holds its marks. */
interface Pending {
  cell: TableCellNode
  rows: number
  width: number
  marked: boolean | undefined
}

type Groups = Pick<TableNode, 'children'>

function hasCounts(table: Groups): boolean {
  for (const group of table.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type === 'table_row' && row.children.some((cell) => (cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1)) return true
    }
  }
  return false
}

function mark(span: 'colspan' | 'rowspan', cell: TableCellNode, covering: Map<Node, TableCellNode>): TableCellNode {
  const added: TableCellNode = { type: 'table_cell', header: false, span, children: [] }
  covering.set(added, cell)
  return added
}

/** Whether the `colspan - 1` cells behind `cells[at]` are its marks. */
function markedColumns(cells: readonly TableCellNode[], at: number, colspan: number): boolean {
  for (let k = 1; k < colspan; k++) if (cells[at + k]?.span !== 'colspan') return false
  return true
}

class GroupMarks {
  private readonly pending: Pending[] = []
  private out: TableCellNode[] = []
  private column = 0
  private added = false
  /** The cells of this group already in `unspelled`; a cell belongs to one group only. */
  private readonly lost = new Set<TableCellNode>()

  private readonly covering: Map<Node, TableCellNode>
  private readonly unspelled: TableCellNode[]

  constructor(covering: Map<Node, TableCellNode>, unspelled: TableCellNode[]) {
    this.covering = covering
    this.unspelled = unspelled
  }

  /** The cells of `row` with the marks of its counts, by the column counting of C2-B-172, or null where it needs none. */
  row(row: TableRowNode): TableCellNode[] | null {
    this.out = []
    this.column = 0
    this.added = false
    const cells = row.children
    for (let at = 0; at < cells.length; at++) this.place(cells, at)
    this.takePending(undefined)
    // A row span that no cell of this row reaches has no place in it.
    for (let at = this.column; at < this.pending.length; at++) {
      const held = this.pending[at]
      if (held === undefined || held.rows <= 0) continue
      held.rows--
      this.lose(held.cell)
    }
    return this.added ? this.out : null
  }

  /** Reports every row span with rows left at the end of its group: a cell of a later row took its slot (carve#6737). */
  finish(): void {
    for (const held of this.pending) if (held !== undefined && held.rows > 0) this.lose(held.cell)
  }

  private lose(cell: TableCellNode): void {
    if (this.lost.has(cell)) return
    this.lost.add(cell)
    this.unspelled.push(cell)
  }

  private place(cells: readonly TableCellNode[], at: number): void {
    const cell = cells[at]!
    this.takePending(cell)
    this.out.push(cell)
    const held = this.pending[this.column]
    if (cell.span === 'rowspan' && held?.marked === true) held.rows--
    const colspan = cell.colspan ?? 1
    const marked = cell.span !== undefined || colspan === 1 || markedColumns(cells, at, colspan)
    if (!marked) {
      for (let k = 1; k < colspan; k++) this.out.push(mark('colspan', cell, this.covering))
      this.added = true
    }
    if ((cell.rowspan ?? 1) > 1) this.pending[this.column] = { cell, rows: cell.rowspan! - 1, width: colspan, marked: undefined }
    this.column += marked ? 1 : colspan
  }

  /** The marks of the row spans from above at the column, before the cell `next` of the row. */
  private takePending(next: TableCellNode | undefined): void {
    for (let held = this.pending[this.column]; held !== undefined && held.rows > 0; held = this.pending[this.column]) {
      // The first row below a count tells whether the tree holds its marks.
      held.marked ??= next?.span === 'rowspan'
      if (held.marked) return
      // A `^` below a cell of more than one column joins nothing, so that row span stays unspelled.
      if (held.width === 1) {
        this.out.push(mark('rowspan', held.cell, this.covering))
        this.added = true
      } else this.lose(held.cell)
      held.rows--
      this.column += held.width
    }
  }
}

function markTable(table: Groups, covering: Map<Node, TableCellNode>, unspelled: TableCellNode[],
  undo: [TableRowNode, TableCellNode[]][]): void {
  for (const group of table.children) {
    if (group.type === 'comment') continue
    const marks = new GroupMarks(covering, unspelled)
    for (const row of group.children) {
      const cells = row.type === 'table_row' ? marks.row(row) : null
      if (cells === null || row.type !== 'table_row') continue
      undo.push([row, row.children])
      row.children = cells
    }
    marks.finish()
  }
}

/** The number of cells that each row of `table` with span marks to add is written with. */
export function writtenWidths(table: TableNode): ReadonlyMap<TableRowNode, number> {
  const widths = new Map<TableRowNode, number>()
  if (!hasCounts(table)) return widths
  const undo: [TableRowNode, TableCellNode[]][] = []
  markTable(table, new Map(), [], undo)
  for (const [row, cells] of undo) {
    widths.set(row, row.children.length)
    row.children = cells
  }
  return widths
}

/** Adds the marks of C2-W-145 to every table of `document` whose counts lack them, or null for none. */
export function addSpanMarks(document: Node): SpanMarks | null {
  const covering = new Map<Node, TableCellNode>()
  const unspelled: TableCellNode[] = []
  const undo: [TableRowNode, TableCellNode[]][] = []
  const stack: Node[] = [document]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'table' && hasCounts(node)) markTable(node, covering, unspelled, undo)
    // An inline parent cannot contain a table. This keeps span discovery on the block skeleton.
    if (!INLINE_ONLY.has(node.type)) forEachSlot(node, (nodes) => { for (const child of nodes) stack.push(child) })
  }
  if (undo.length === 0 && unspelled.length === 0) return null
  return { covering, unspelled, restore: () => { for (const [row, cells] of undo) row.children = cells } }
}

/** A cell of a row that spans further rows or columns. */
export interface CellSpan {
  /** Its place among the cells of the tree's row. */
  readonly at: number
  /** For each further row or column, the place of its mark among the cells of its row, undefined where only the count gives it. */
  readonly marks: readonly (number | undefined)[]
}

/** A row of a table as it is written, with the marks of its counts. */
export interface RowLayout {
  /** The places of its group in the table and of the row in that group. */
  readonly group: number
  readonly row: number
  /** The place in the written row of each cell of the tree's row, and the cells written. */
  readonly places: readonly number[]
  readonly cells: readonly TableCellNode[]
  readonly rowSpans: readonly CellSpan[]
  readonly columnSpans: readonly CellSpan[]
}

/** What a cell holds: a join can cut its counts short and take in its attributes. */
const contentKey = ({ span, children }: TableCellNode): string => span ?? children.map(treeKey).join('')

const pipesIn = (cell: TableCellNode | undefined): number => cell === undefined ? 0 : treeKey(cell).split(CELL_PIPE).length - 1

/** The places of the cells with each content, the last one first. */
function placesByContent(cells: readonly TableCellNode[]): Map<string, number[]> {
  const places = new Map<string, number[]>()
  for (const [at, cell] of [...cells.entries()].reverse()) {
    const key = contentKey(cell)
    const same = places.get(key)
    if (same === undefined) places.set(key, [at])
    else same.push(at)
  }
  return places
}

/**
 * The place among the written `cells` of each cell of their source `read`, and the end of the row. A cell that joins
 * others holds the pipes between them. Where one of those lost a pipe of its own, that is too few, so the cell behind the
 * join is looked for by its content.
 */
function writtenPlaces(cells: readonly TableCellNode[], read: readonly TableCellNode[]): number[] {
  const later = placesByContent(cells)
  const starts: number[] = []
  let place = 0
  for (const [at, cell] of read.entries()) {
    starts.push(place)
    let pipes = pipesIn(cell) - pipesIn(cells[place++])
    if (pipes <= 0) continue
    while (pipes > 0 && place < cells.length) pipes -= 1 + pipesIn(cells[place++])
    const next = read[at + 1]
    const same = next === undefined ? [] : later.get(contentKey(next)) ?? []
    while ((same.at(-1) ?? place) < place) same.pop()
    const found = same.at(-1) ?? place
    // Each cell of the source behind this one has a place of its own.
    if (found - at <= cells.length - read.length + 1) place = found
  }
  return [...starts, place]
}

const columnMarksOf = (row: readonly TableCellNode[]): number[] => row.flatMap(({ span }, at) => span === 'colspan' ? [at] : [])

/** The places of the `<` marks of a written row that are marks in its source `read` too. */
function standingMarks(cells: readonly TableCellNode[], read: TableRowNode): ReadonlySet<number> {
  const marks = columnMarksOf(cells)
  const others = columnMarksOf(read.children)
  // A source holds no mark more, so as many are the same ones, also where cells were split or joined.
  if (others.length >= marks.length) return new Set(marks)
  if (cells.length === read.children.length) return new Set(marks.filter((at) => read.children[at]?.span === 'colspan'))
  const places = writtenPlaces(cells, read.children)
  const held = new Set(places.at(-1) === cells.length ? others.map((at) => places[at]) : [])
  return new Set(marks.filter((at) => held.has(at)))
}

/** The `<` marks of a row that its source `read` lost: the place of the cell that has each, and its own as in `CellSpan`. */
export function lostColumnMarks({ columnSpans, places, cells }: RowLayout,
  read: TableRowNode): { at: number, place: number | undefined }[] {
  if (columnSpans.length === 0) return []
  const standing = standingMarks(cells, read)
  return columnSpans.flatMap(({ at, marks }) => {
    const first = (places[at] ?? 0) + 1
    return marks.flatMap((place, step) => standing.has(first + step) ? [] : [{ at, place }])
  })
}

interface MarkedRow {
  readonly at: number
  readonly cells: readonly TableCellNode[]
  /** The place of each cell in the tree's row, undefined for an added mark. */
  readonly own: readonly (number | undefined)[]
}

/** The marks below the cell at `place` of the row `index`, down to the first row without one. */
function marksBelow(rows: readonly MarkedRow[], index: number, place: number): (number | undefined)[] {
  const marks: (number | undefined)[] = []
  for (let at = index + 1; rows[at]?.cells[place]?.span === 'rowspan'; at++) marks.push(rows[at]?.own[place])
  return marks
}

/** The marks behind the cell at `place`, up to the first cell that is none. */
function marksBehind({ cells, own }: MarkedRow, place: number): (number | undefined)[] {
  let end = place + 1
  while (cells[end]?.span === 'colspan') end++
  return own.slice(place + 1, end)
}

/** The cells of a row that have marks. */
function spansIn({ cells, own }: MarkedRow, marksOf: (place: number) => (number | undefined)[]): CellSpan[] {
  return cells.flatMap((cell, place) => {
    const at = own[place]
    const marks = cell.span !== undefined || at === undefined ? [] : marksOf(place)
    return at === undefined || marks.length === 0 ? [] : [{ at, marks }]
  })
}

/** The rows of `table` as they are written, in their order. */
export function rowLayouts(table: Groups): RowLayout[] {
  const covering = new Map<Node, TableCellNode>()
  const undo: [TableRowNode, TableCellNode[]][] = []
  if (hasCounts(table)) markTable(table, covering, [], undo)
  const layouts = table.children.flatMap((part, group) => {
    if (part.type === 'comment') return []
    const rows = part.children.flatMap((row, at): MarkedRow[] => {
      if (row.type !== 'table_row') return []
      let next = 0
      return [{ at, cells: row.children, own: row.children.map((cell) => covering.has(cell) ? undefined : next++) }]
    })
    return rows.map((marked, index): RowLayout => ({
      group, row: marked.at, cells: marked.cells,
      places: marked.own.flatMap((at, place) => at === undefined ? [] : [place]),
      rowSpans: spansIn(marked, (place) => marksBelow(rows, index, place)),
      columnSpans: spansIn(marked, (place) => marksBehind(marked, place)),
    }))
  })
  // A tree can hold one row node twice.
  for (const [row, cells] of undo.reverse()) row.children = cells
  return layouts
}
