// The tables of a tree or of its source by row and cell, in the form a source can hold (write-cell-forms.ts), and the
// lines of a source that hold each row.
import { pushAll } from './arrays.ts'
import {
  type CommentNode, type Inline, isInlineParent, type Node, type Position, type TableCellNode, type TableNode, type TableRowNode,
} from './ast.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { type CellForms, type CellItem, isBlank, type NodeLoss, readAttributes, sameCell, sameField } from './write-cell-forms.ts'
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

export type Group = Exclude<TableNode['children'][number], CommentNode>

export const isGroup = (node: TableNode['children'][number]): node is Group => node.type !== 'comment'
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

/** The places of the content cells of a row among its cells: a row can hold one node object twice. */
export function contentPlaces(row: TableRowNode): number[] {
  const cells = contentCells(row)
  let next = 0
  return row.children.flatMap((cell, at) => {
    if (cell !== cells[next]) return []
    next++
    return [at]
  })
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
function differingRows(a: FormTable, b: FormTable | undefined): Map<number, FormRow> {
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

type IsFieldLost = (node: Node, field: string) => boolean

/** The counts of a span place the cells of other rows, also where the source holds less of them. */
const SPAN_FIELDS: ReadonlySet<string> = new Set(['colspan', 'rowspan'])

/** The fields that no pipe table holds, and those that it does not hold at a group. */
const UNWRITTEN: ReadonlySet<string> = new Set(['dir', 'scope'])
const UNWRITTEN_GROUP: ReadonlySet<string> = new Set(['attrs', 'lang'])

/** `node` without what no source holds or a report names, which would be a loss of its own again. */
function spelled<T extends TableCellNode | TableRowNode | Group>(node: T, isFieldLost: IsFieldLost): T {
  const copy = { ...node }
  const isGroupNode = node.type !== 'table_cell' && node.type !== 'table_row'
  for (const field of Object.keys(node)) {
    const isUnwritten = UNWRITTEN.has(field) || (isGroupNode && UNWRITTEN_GROUP.has(field))
    if (!isUnwritten && (SPAN_FIELDS.has(field) || !isFieldLost(node, field))) continue
    if (!isUnwritten && field === 'attrs' && copy.attrs !== undefined) copy.attrs = readAttributes(copy.attrs)
    else Reflect.deleteProperty(copy, field)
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
    const rows = group.children.filter(isRow).flatMap((row) => {
      const index = at++
      const form = forms.get(index) ?? (whole ? source.rows[index] : undefined)
      return form === undefined ? [] : [{ index, columns: columnsOf(row), row: rowWith({ row, cells: form.cells }, isFieldLost) }]
    })
    if (rows.length === 0) continue
    if (whole) groups.push({ ...group, children: rows.map(({ row }) => row) })
    else pushAll(parts, rows.map(({ index, columns, row }) =>
      ({ table: tableOf([{ ...group, children: [row] }], columns), indexes: [index] })))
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
 * the missing one. `own` are the forms of the tree, `forms` those of a source.
 */
export function missingContent(own: CellForms, forms: CellForms, items: readonly CellItem[], back: readonly CellItem[],
  isNamed: (node: Node) => boolean): NodeLoss[] {
  const texts = back.flatMap(({ node }) => node.type === 'text' ? [node.value] : []).join('\n')
  const others = nodesByKey(back)
  const losses: NodeLoss[] = []
  const open: CellItem[] = []
  const named = (item: CellItem): boolean => item.from.some(isNamed)
  for (const item of [...items.filter((each) => !named(each)), ...items.filter(named)]) {
    if (item.node.type === 'text') pushAll(losses, missingTexts(item, texts))
    else if (others.get(treeKey(item.node))?.shift() === undefined) open.push(item)
  }
  pushAll(losses, missingNodes(own, forms, open, [...others.values()].flat(), isNamed))
  return losses
}

/** What the nodes of `open` lose that no node of `left`, the rest of the source, is equal to. */
function missingNodes(own: CellForms, forms: CellForms, open: readonly CellItem[], left: Inline[],
  isNamed: (node: Node) => boolean): NodeLoss[] {
  const losses: NodeLoss[] = []
  // Two passes, so that a node with another content takes none that is the rest of another one.
  const others = open.filter(({ node }) => !takeAsRead(own, node, left))
  for (const { node, from } of others) {
    const at = left.findIndex((other) => other.type === node.type &&
      (sameForm(own, node, from, other) || changedField(own, node, from, other) !== undefined || sameContent(node, other)))
    const [other] = at < 0 ? [] : left.splice(at, 1)
    if (other === undefined) {
      pushAll(losses, from.map((source) => [source, null]))
      continue
    }
    const changed = changedField(own, node, from, other)
    const fields = [...differingFields(own.nodeAsRead(node, other), other), ...changed === undefined ? [] : [changed]]
    const isWhole = changed !== undefined || sameContent(node, other)
    pushAll(losses, from.flatMap((source) => {
      const missing: NodeLoss[] = fields.map((field) => [source, field])
      if (!isWhole) pushAll(missing, missingInside(own, forms, source, other, isNamed))
      return missing.length === 0 ? [[source, null]] : missing
    }))
  }
  return losses
}

/** The field that holds the content of a leaf. */
const LEAF_FIELDS: readonly string[] = ['value', 'href', 'src']

/** The content that the leaf `node`, made of `from`, has with another value in the source: a line comment takes in what follows. */
function changedField(own: CellForms, node: Inline, from: readonly Inline[], back: Inline): string | undefined {
  if (node.type !== back.type || isInlineParent(node)) return undefined
  const isComment = node.type === 'comment' && back.type === 'comment' && node.form === back.form
  return LEAF_FIELDS.find((field) => Object.hasOwn(node, field) && !sameField(node, back, field) &&
    (isComment || (field === 'value' && readsZero(node, back)) || from.some((source) => own.losesField(source, field))))
}

/** Whether `back` holds the value of `node` but for a NUL, which reads as another character. */
const readsZero = (node: Inline, back: Inline): boolean => 'value' in node && 'value' in back &&
  node.value.includes('\0') && node.value.replaceAll('\0', '\uFFFD') === back.value

/** The nodes of `items` that are no text, by their key. */
function nodesByKey(items: readonly CellItem[]): Map<string, Inline[]> {
  const nodes = new Map<string, Inline[]>()
  for (const { node } of items) {
    if (node.type === 'text') continue
    const key = treeKey(node)
    const same = nodes.get(key)
    if (same === undefined) nodes.set(key, [node])
    else same.push(node)
  }
  return nodes
}

/** The fields that can be lost while their node stands in the source. */
const OWN_FIELDS: readonly string[] = ['form', 'alt', 'tooltip', 'attrs', 'lang', 'dir']

function withoutFields<T extends Node>(node: T): T {
  const copy = { ...node }
  for (const field of OWN_FIELDS) Reflect.deleteProperty(copy, field)
  return copy
}

/** The field of a tag or a mention that takes in the text behind it in the source `back`. */
function grownField(node: Inline, back: Inline): 'name' | 'target' | null {
  if (node.type === 'tag' && back.type === 'tag') return isLonger(back.name, node.name) ? 'name' : null
  if (node.type === 'mention' && back.type === 'mention') return isLonger(back.target, node.target) ? 'target' : null
  return null
}

const isLonger = (value: string, start: string): boolean => value !== start && value.startsWith(start)

/** Whether the source holds `node` as `back`, but for the fields that it can lose. */
const sameContent = (node: Inline, back: Inline): boolean =>
  grownField(node, back) !== null || treesEqual(withoutFields(node), withoutFields(back))

function differingFields(node: Inline, back: Inline): string[] {
  const grown = grownField(node, back)
  const fields = OWN_FIELDS.filter((field) => !sameField(node, back, field))
  return grown === null ? fields : [grown, ...fields]
}

/** Takes the node of `left` that is `node` but for the fields that a report names. */
function takeAsRead(own: CellForms, node: Inline, left: Inline[]): boolean {
  const at = left.findIndex((other) => {
    const read = own.nodeAsRead(node, other)
    return read !== node && treesEqual(read, other)
  })
  if (at >= 0) left.splice(at, 1)
  return at >= 0
}

/** Whether the source holds the form `node`, made of `from`, as `back`, but for its content. A link to another place is another one. */
function sameForm(own: CellForms, node: Inline, from: readonly Inline[], back: Inline): boolean {
  if (!isInlineParent(back)) return false
  return LEAF_FIELDS.some((field) => from.some((source) => own.losesField(source, field))) ||
    treesEqual(withoutFields(withoutContent(node)), withoutFields(withoutContent(back)))
}

function withoutContent<T extends Node>(node: T): T {
  const copy = { ...node }
  Reflect.set(copy, 'children', [])
  return copy
}

/** The key of `node` without its content and the fields that it can lose while it stands. */
export const formKey = (node: Node): string => treeKey(withoutFields(withoutContent(node)))

/** Whether the source holds `node` as `back`, but for its content and the fields that a report names. */
export const sameWrapper = (own: CellForms, node: Inline, back: Inline): boolean => node.type === back.type &&
  isInlineParent(node) && isInlineParent(back) && treesEqual(withoutContent(own.nodeAsRead(node, back)), withoutContent(back))

export function missingInside(own: CellForms, forms: CellForms, node: Node, other: Node,
  isNamed: (node: Node) => boolean): NodeLoss[] {
  if (!isInlineParent(node) || !isInlineParent(other) || node.children.length === 0) return [[node, null]]
  const inside = missingContent(own, forms, forms.cell(node.children), forms.cell(other.children), isNamed)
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
    // An empty group has no place.
    const start = table.children.find(({ pos }) => pos !== undefined)?.pos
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
