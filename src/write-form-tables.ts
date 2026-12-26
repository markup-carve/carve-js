// The tables of a tree or of its source by row and cell, in the form a source can hold (write-cell-forms.ts), and the
// lines of a source that hold each row.
import { pushAll } from './arrays.ts'
import {
  type CommentNode, type Inline, isInlineParent, type Node, type Position, type TableCellNode, type TableNode, type TableRowNode,
} from './ast.ts'
import { treeKey } from './ast-json.ts'
import { type CellForms, type CellItem, isBlank, type NodeLoss, sameCell } from './write-cell-forms.ts'
import { columnOffset } from './write-state.ts'
import { CELL_PIPE } from './write-tables.ts'

export interface FormRow {
  readonly row: TableRowNode
  /** The content of each of its `contentCells`. */
  readonly cells: readonly (readonly CellItem[])[]
}

export interface FormTable {
  readonly table: TableNode
  readonly rows: readonly FormRow[]
}

type Group = Exclude<TableNode['children'][number], CommentNode>

const isGroup = (node: TableNode['children'][number]): node is Group => node.type !== 'comment'
const isMark = (cell: TableCellNode): boolean => cell.span !== undefined && cell.children.length === 0
const isRow = (node: Node): node is TableRowNode => node.type === 'table_row'

function contentOf(cell: TableCellNode): readonly Inline[] {
  const block = cell.children[0]
  return block?.type === 'cell_paragraph' ? block.children : []
}

/** The cells of a row without the marks of a span, which a tree with counts does not hold. */
export function contentCells(row: TableRowNode): TableCellNode[] {
  return row.children.filter((cell) => !isMark(cell))
}

/** The rows of `table`, which its source reads as `back`. */
export function formTable(forms: CellForms, table: TableNode, back?: FormTable): FormTable {
  const rows = table.children.filter(isGroup).flatMap((group) => group.children.filter(isRow))
  return { table, rows: rows.map((row, r) => ({ row, cells: contentCells(row).map((cell, at) =>
    forms.cell(contentOf(cell), back?.rows[r]?.cells[at])) })) }
}

export function sameRow(a: FormRow, b: FormRow): boolean {
  return a.cells.length === b.cells.length && a.cells.every((cell, at) => sameCell(cell, b.cells[at] ?? []))
}

/** The rows of `a`, by index, that `b` holds in another form; every row where the numbers of rows differ. */
export function differingRows(a: FormTable, b: FormTable | undefined): Map<number, FormRow> {
  const others = b?.rows.length === a.rows.length ? b.rows : []
  const rows = new Map<number, FormRow>()
  for (const [at, row] of a.rows.entries()) {
    const other = others[at]
    if (other === undefined || !sameRow(row, other)) rows.set(at, row)
  }
  return rows
}

/** Whether a cell of `table` reaches into another row. */
export function crossesRows(table: TableNode): boolean {
  return table.children.some((group) => isGroup(group) && group.children.some((row) => isRow(row) &&
    row.children.some((cell) => cell.rowspan !== undefined || cell.span === 'rowspan')))
}

/** Whether the groups of `table` and its source `back` have the same numbers of rows, with the same comments between them. */
export function sameGroups(table: TableNode, back: TableNode | undefined): boolean {
  return back?.children.length === table.children.length && table.children.every((group, at) => {
    const other = back.children[at]
    return other?.type === group.type && (!isGroup(group) || !isGroup(other) || other.children.length === group.children.length)
  })
}

type IsFieldLost = (node: Node, field: string) => boolean

/** The counts of a span place the cells of other rows, also where the source holds less of them. */
const SPAN_FIELDS: ReadonlySet<string> = new Set(['colspan', 'rowspan'])

/** `node` without the fields that a report names, since each of them would be a loss of its own again. */
function spelled<T extends TableCellNode | TableRowNode | Group>(node: T, isFieldLost: IsFieldLost): T {
  const copy = { ...node }
  for (const field of Object.keys(node)) {
    if (!SPAN_FIELDS.has(field) && isFieldLost(node, field)) Reflect.deleteProperty(copy, field)
  }
  return copy
}

function rowWith({ row, cells }: FormRow, isFieldLost: IsFieldLost): TableRowNode {
  let at = 0
  return { ...spelled(row, isFieldLost), children: row.children.map((cell) => isMark(cell) ? cell
    : { ...spelled(cell, isFieldLost), children: [{ type: 'cell_paragraph', children: (cells[at++] ?? []).map(({ node }) => node) }] }) }
}

/** A table with some rows of `source`, without what stands around the rows, and the index in `source` of each of them. */
export interface TablePart {
  readonly table: TableNode
  readonly indexes: readonly number[]
}

/** The rows `forms`, by index, of `source`: each in a table of its own, or among all rows, also where a cell crosses rows. */
export function partsOf(source: FormTable, forms: ReadonlyMap<number, FormRow>, amongAll: boolean,
  isFieldLost: IsFieldLost): TablePart[] {
  const whole = amongAll || crossesRows(source.table)
  const parts: TablePart[] = []
  const groups: Group[] = []
  let at = 0
  for (const supplied of source.table.children.filter(isGroup)) {
    const group = spelled(supplied, isFieldLost)
    const rows: TableRowNode[] = []
    for (const row of group.children.filter(isRow)) {
      const index = at++
      const form = forms.get(index) ?? (whole ? source.rows[index] : undefined)
      if (form === undefined) continue
      const written = rowWith({ row, cells: form.cells }, isFieldLost)
      if (whole) rows.push(written)
      else parts.push({ table: tableOf([{ ...group, children: [written] }], columnsOf(row)), indexes: [index] })
    }
    groups.push({ ...group, children: rows })
  }
  return whole ? [{ table: tableOf(groups, source.table.columns.length), indexes: source.rows.map((_, index) => index) }] : parts
}

/** The columns of a row on its own. The marks of a colspan are counted at its cell. */
function columnsOf(row: TableRowNode): number {
  const counted = row.children.filter((cell) => !isMark(cell) || cell.span === 'rowspan').map(({ colspan }) => colspan ?? 1)
  return Math.max(row.children.length, counted.reduce((sum, count) => sum + count, 0))
}

function tableOf(children: Group[], columns: number): TableNode {
  return { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children }
}

/** The rows of `a` that `b` loses something of. Where cells cross rows, a mark of a span that is no cell adds nothing. */
export function lossyRows(a: FormTable, b: FormTable): Map<number, FormRow> {
  const rows = differingRows(a, b)
  if (rows.size > 0 && crossesRows(a.table)) {
    for (const [at, { cells }] of rows) {
      if (cells.every((cell, column) => sameCell(cell, b.rows[at]?.cells[column] ?? []))) rows.delete(at)
    }
  }
  return rows
}

/** A table whose only cell has the content `items`. */
export function cellTable(items: readonly CellItem[]): TableNode {
  const cell: TableCellNode = { type: 'table_cell', header: false,
    children: [{ type: 'cell_paragraph', children: items.map(({ node }) => node) }] }
  return tableOf([{ type: 'table_body', children: [{ type: 'table_row', children: [cell] }] }], 1)
}

/**
 * What of `items`, the content of a cell, its source `back` does not hold. Of two equal nodes the one that `isNamed` is
 * the missing one.
 */
export function missingContent(forms: CellForms, items: readonly CellItem[], back: readonly CellItem[],
  isNamed: (node: Node) => boolean): NodeLoss[] {
  const texts = back.flatMap(({ node }) => node.type === 'text' ? [node.value] : []).join('\n')
  const others = new Map<string, Inline[]>()
  for (const { node } of back) {
    if (node.type === 'text') continue
    const key = treeKey(node)
    const same = others.get(key)
    if (same === undefined) others.set(key, [node])
    else same.push(node)
  }
  const losses: NodeLoss[] = []
  const open: CellItem[] = []
  const named = (item: CellItem): boolean => item.from.some(isNamed)
  for (const item of [...items.filter((each) => !named(each)), ...items.filter(named)]) {
    if (item.node.type === 'text') pushAll(losses, missingTexts(item, texts))
    else if (others.get(treeKey(item.node))?.shift() === undefined) open.push(item)
  }
  const left = [...others.values()].flat()
  for (const { node, from } of open) {
    const at = left.findIndex((other) => other.type === node.type && isInlineParent(other))
    const [other] = at < 0 ? [] : left.splice(at, 1)
    for (const source of from) pushAll(losses, missingInside(forms, source, other, isNamed))
  }
  return losses
}

function missingInside(forms: CellForms, node: Inline, other: Inline | undefined, isNamed: (node: Node) => boolean): NodeLoss[] {
  if (other === undefined || !isInlineParent(node) || !isInlineParent(other) || node.children.length === 0) return [[node, null]]
  const inside = missingContent(forms, forms.cell(node.children), forms.cell(other.children), isNamed)
  return inside.length === 0 ? [[node, null]] : inside
}

function missingTexts({ from }: CellItem, texts: string): NodeLoss[] {
  return from.flatMap((node): NodeLoss[] => {
    if (node.type !== 'text') return []
    const value = node.value.replaceAll('\n', ' ').replaceAll('\0', '\uFFFD').replace(/^[ \t]+|[ \t]+$/gu, '')
    return isBlank(value) || texts.includes(value) ? [] : [[node, 'value']]
  })
}

/** The lines of a row in a source, by index: the first, the one behind the last, and the column of its pipe. */
interface RowPlace {
  readonly from: number
  readonly end: number
  readonly column: number
}

const CONTINUATION = '+'

/** The rows of the pipe tables of a source by their lines. */
export class RowLines {
  private readonly lines: string[]

  constructor(source: string) {
    this.lines = source.split('\n')
  }

  /** The place of each row of `table`, which is read from the source; empty for a delimited table. */
  private places({ table, rows }: FormTable): RowPlace[] {
    const start = table.children[0]?.pos
    if (start === undefined) return []
    const places: RowPlace[] = []
    let next = start.startLine - 1
    for (const { row } of rows) {
      // The first row of a note stands behind its label. A row over more than one line has no place of its own.
      const { from, column } = this.pipeAt(row.pos ?? (places.length === 0 ? start : null), next)
      if (from === this.lines.length) break
      next = from + 1
      while (this.mark(next, column) === CONTINUATION) next++
      places.push({ from, end: next, column })
    }
    return places
  }

  /** The line and the column of the first row from `own` on, or from the line `next` where that is null. */
  private pipeAt(own: Position | null, next: number): Pick<RowPlace, 'from' | 'column'> {
    let from = own === null ? next : own.startLine - 1
    const columnAt = (line: number): number => own === null ? this.indent(line) : own.startColumn - 1
    while (from < this.lines.length && this.mark(from, columnAt(from)) !== CELL_PIPE) from++
    return { from, column: columnAt(from) }
  }

  /** The width of the quote marks and blanks in front of a line. */
  private indent(line: number): number {
    return /^[ >]*/u.exec(this.lines[line] ?? '')?.[0].length ?? 0
  }

  private mark(line: number, column: number): string | undefined {
    const text = this.lines[line] ?? ''
    return text[columnOffset(text, column)]
  }

  /** The lines of each row of `table` without what stands in front of them. */
  of(table: FormTable): string[][] {
    return this.places(table).map(({ from, end, column }) =>
      this.lines.slice(from, end).map((line) => line.slice(columnOffset(line, column))))
  }

  /** Whether each of the rows `indexes` of `table` has a place. */
  has(table: FormTable, indexes: Iterable<number>): boolean {
    const { length } = this.places(table)
    return [...indexes].every((index) => index < length)
  }

  /** The source with the lines `rows`, by table and index, in the place of those of the `tables` it reads as. */
  with(tables: readonly FormTable[], rows: ReadonlyMap<number, ReadonlyMap<number, readonly string[]>>): string {
    const changes = [...rows].flatMap(([at, found]) => {
      const table = tables[at]
      const places = table === undefined ? [] : this.places(table)
      return [...found].flatMap(([index, lines]) => {
        const place = places[index]
        return place === undefined ? [] : [{ place, lines }]
      })
    }).sort((a, b) => a.place.from - b.place.from)
    const out: string[] = []
    let from = 0
    for (const { place, lines } of changes) {
      pushAll(out, this.lines.slice(from, place.from))
      const line = this.lines[place.from] ?? ''
      const prefix = line.slice(0, columnOffset(line, place.column))
      lines.forEach((written, at) => out.push((at === 0 ? prefix : innerPrefix(prefix)) + written))
      from = place.end
    }
    return [...out, ...this.lines.slice(from)].join('\n')
  }
}

/** What stands in front of a further line of a row: the quote marks, and blanks for all else. */
function innerPrefix(prefix: string): string {
  return prefix.replace(/(?<! |^)>|>(?! )|[^> ]/gu, ' ')
}
