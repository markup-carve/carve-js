// C2-W-145: a span count that no mark cell covers, as an import or a bridge gives it (C2-A-093), is
// written with the marks a parse reads back as that count. Marks the tree already holds stay as they
// are. The rows hold the added mark cells while the writer runs and get their own cells back after it.
import { treeKey } from './ast-json.ts'
import type { SpanCuts } from './write-span-limit.ts'
import { forEachSlot, INLINE_PARENTS, type Node, type TableCellNode, type TableNode, type TableRowNode } from './ast.ts'

/** C2-W-145: the columns written for a count that no mark cell gives, `written_colspan` in `data/limits.json` of the specification. */
export const WRITTEN_COLSPAN = 1000

const INLINE_ONLY: ReadonlySet<string> = new Set(INLINE_PARENTS)

export interface SpanMarks {
  /** The covering cell of each added mark, which a loss on the mark is reported at. */
  covering: Map<Node, TableCellNode>
  /** The cells whose row span has no spelling, as another cell of a later row takes its columns or a row ends before them. */
  unspelled: TableCellNode[]
  restore: () => void
}

/** A row span from above that holds a column: its cell, the rows it still takes, its width, and whether the tree holds its marks. */
interface Pending {
  cell: TableCellNode
  rows: number
  width: number
  marked: boolean | undefined
  /** Whether a row ended before its columns. A `^` with no cell right above it is text, so an empty cell holds each column. */
  cut?: true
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

function mark(span: 'colspan' | 'rowspan' | undefined, cell: TableCellNode, covering: Map<Node, TableCellNode>): TableCellNode {
  const added: TableCellNode = { type: 'table_cell', header: false, ...(span !== undefined && { span }), children: [] }
  covering.set(added, cell)
  return added
}

/** Whether the `colspan - 1` cells behind `cells[at]` are its marks. */
export function markedColumns(cells: readonly TableCellNode[], at: number, colspan: number): boolean {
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
    this.takePending(cells, cells.length)
    // A row span that no cell of this row reaches has no place in it.
    for (let at = this.column; at < this.pending.length; at++) {
      const held = this.pending[at]
      if (held === undefined || held.rows <= 0) continue
      held.rows--
      held.cut = true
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
    this.takePending(cells, at)
    this.out.push(cell)
    const held = this.pending[this.column]
    if (cell.span === 'rowspan' && held?.marked === true) held.rows--
    const supplied = cell.colspan ?? 1
    const marked = cell.span !== undefined || supplied === 1 || markedColumns(cells, at, supplied)
    // A step behind the write lays out the rows of the tree with its supplied counts.
    const colspan = marked ? supplied : Math.min(supplied, WRITTEN_COLSPAN)
    if (!marked) {
      for (let k = 1; k < colspan; k++) this.out.push(mark('colspan', cell, this.covering))
      this.added = true
    }
    // Only its own count: a `<` behind the cell may belong to a row span from above.
    if (cell.span === undefined) this.cutCovered(colspan)
    if ((cell.rowspan ?? 1) > 1) {
      const width = Math.max(colspan, 1 + columnRun(cells, at))
      this.pending[this.column] = { cell, rows: cell.rowspan! - 1, width, marked: undefined }
    }
    this.column += marked ? 1 : colspan
  }

  /** C2-W-145: a row span ends where the cell at the column covers a later column of its own, and no row gets a mark for it. */
  private cutCovered(width: number): void {
    const end = Math.min(this.column + width, this.pending.length)
    for (let at = this.column + 1; at < end; at++) {
      const held = this.pending[at]
      if (held === undefined || held.rows <= 0) continue
      held.rows = 0
      this.lose(held.cell)
    }
  }

  /** The marks of the row spans from above at the column, before the cell `at` of the row. */
  private takePending(cells: readonly TableCellNode[], at: number): void {
    for (let held = this.pending[this.column]; held !== undefined && held.rows > 0; held = this.pending[this.column]) {
      // The first row below a count tells whether the tree holds its marks.
      held.marked ??= cells[at]?.span === 'rowspan'
      if (held.marked) return
      const { cut } = held
      this.out.push(mark(cut ? undefined : 'rowspan', held.cell, this.covering))
      // C2-B-172: a `^` joins a cell of several columns with one `<` for each other column.
      // The `<` cells the row starts with are such marks.
      const missing = held.width - (cut ? 0 : Math.min(columnRun(cells, at - 1), held.width - 1))
      for (let k = 1; k < missing; k++) this.out.push(mark(cut ? undefined : 'colspan', held.cell, this.covering))
      this.added = true
      held.rows--
      this.column += missing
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

/** Calls `visit` for each node of the block skeleton of `root`. An inline parent cannot contain a table. */
export function eachBlock(root: Node, visit: (node: Node) => void): void {
  const stack: Node[] = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    visit(node)
    if (!INLINE_ONLY.has(node.type)) forEachSlot(node, (nodes) => { for (const child of nodes) stack.push(child) })
  }
}

/** Adds the marks of C2-W-145 to every table of `document` whose counts lack them, or null for none. */
export function addSpanMarks(document: Node, cuts: SpanCuts | null = null): SpanMarks | null {
  const covering = new Map<Node, TableCellNode>()
  const unspelled: TableCellNode[] = []
  const undo: [TableRowNode, TableCellNode[]][] = []
  eachBlock(document, (node) => {
    if (node.type !== 'table' || !hasCounts(node)) return
    cuts?.cut(node)
    markTable(node, covering, unspelled, undo)
  })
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

/** A `<` that stands alone between pipes or the ends of a text, as a mark that a joined cell holds does. A head row has `|= <`. */
const HELD_MARK = /(?:\||(?<!\\)")=?(?: |\\t)*(?:\\\\)?<(?: |\\t)*(?=(?:\\\\)?\||")/gu

/** The number of marks that the content of a cell holds. The name of a tag and the text of a mark around it hold none. */
function contentMarks(cell: TableCellNode): number {
  if (cell.span !== undefined) return 0
  const key = treeKey(cell)
  let texts: ReadonlySet<string> | undefined
  return [...key.matchAll(HELD_MARK)].filter((found) => {
    if (found[0].startsWith('|') || !key.startsWith('"', found.index + found[0].length)) return true
    texts ??= new Set(cell.children.flatMap((child) => child.type === 'cell_paragraph' ? child.children : [])
      .map((node) => node.type === 'text' ? JSON.stringify(node.value) : ''))
    return texts.has(`${found[0]}"`)
  }).length
}

/** The marks of the source `read` of a row in their order: true for one that stands, and false for one in the content of a cell. */
const heldMarks = (read: readonly TableCellNode[]): boolean[] =>
  read.flatMap((cell) => cell.span === 'colspan' ? [true] : Array<boolean>(contentMarks(cell)).fill(false))

/**
 * The places of the `<` marks of a written row that are marks in its source `read` too. A cell that joins others holds
 * their marks in its content, so the source has each mark of the row in either form and in the same order. The content of
 * a cell can lose marks in the source, so a mark can have more than one place in the source. It stands where all of them do.
 */
function standingMarks(cells: readonly TableCellNode[], { children: read }: TableRowNode): ReadonlySet<number> {
  const held = heldMarks(read)
  const standsBefore = [0]
  for (const stands of held) standsBefore.push((standsBefore.at(-1) ?? 0) + (stands ? 1 : 0))
  const content = cells.map(contentMarks)
  let marksLeft = cells.filter(({ span }) => span === 'colspan').length
  let contentLeft = content.reduce((sum, count) => sum + count, 0)
  let [marks, others] = [0, 0]
  const standing = new Set<number>()
  for (const [at, cell] of cells.entries()) {
    others += content[at] ?? 0
    contentLeft -= content[at] ?? 0
    if (cell.span !== 'colspan') continue
    marksLeft--
    const last = held.length - 1 - marksLeft
    const [from, to] = [Math.max(marks, last - contentLeft), Math.min(marks + others, last)]
    marks++
    // A row that the writer gave copies of its marks has more than its cells can give. There the place in the row counts.
    const stands = from > to ? cells.length === read.length && read[at]?.span === 'colspan'
      : (standsBefore[to + 1] ?? 0) - (standsBefore[from] ?? 0) === to - from + 1
    if (stands) standing.add(at)
  }
  return standing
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

/** The number of `<` marks directly behind the cell at `place`. */
export function columnRun(cells: readonly { readonly span?: TableCellNode['span'] }[], place: number): number {
  let run = 0
  while (cells[place + run + 1]?.span === 'colspan') run++
  return run
}

interface MarkedRow {
  readonly at: number
  readonly cells: readonly TableCellNode[]
  /** The place of each cell in the tree's row, undefined for an added mark. */
  readonly own: readonly (number | undefined)[]
}

/** The marks below the cell at `place` of the row `index`, down to the first row without one that joins it (C2-B-172). */
function marksBelow(rows: readonly MarkedRow[], index: number, place: number): (number | undefined)[] {
  const marks: (number | undefined)[] = []
  const below = rows[index + 1]?.cells[place]?.span === 'rowspan'
  const run = below ? columnRun(rows[index]?.cells ?? [], place) : 0
  for (let at = index + 1; rows[at]?.cells[place]?.span === 'rowspan'; at++) {
    if (run > 0 && columnRun(rows[at]?.cells ?? [], place) !== run) break
    marks.push(rows[at]?.own[place])
  }
  return marks
}

/** The marks behind the cell at `place`, up to the first cell that is none. */
function marksBehind({ cells, own }: MarkedRow, place: number): (number | undefined)[] {
  return own.slice(place + 1, place + 1 + columnRun(cells, place))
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
