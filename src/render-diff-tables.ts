// renderDiff: the groups, rows and cells in the HTML of one table, found by the tree that wrote it.
import { type Node, type TableNode } from './ast.ts'
import { markedCell, markRowCells } from './render-diff-marks.ts'

/** One `<tr>`. `cells` is null where raw HTML in a cell leaves open which tags are its own. */
export interface RowHtml { html: string, open: string, cells: readonly string[] | null }

/** One written group: its node, its opening tag and its rows. */
export interface GroupHtml { node: TableGroup, open: string, rows: readonly RowHtml[] }

/** The HTML of a table around its groups, and the groups. */
export interface TableHtml { start: string, groups: readonly GroupHtml[], end: string }

type TableGroup = Exclude<TableNode['children'][number], { type: 'comment' }>

const ELEMENTS: Readonly<Record<TableGroup['type'], string>> = { table_head: 'thead', table_body: 'tbody', table_foot: 'tfoot' }
const TABLE_TAG = /<(\/?)(table|thead|tbody|tfoot|tr|td|th)(?=[\s/>])[^>]*>/gi
/** Raw HTML in a caption can hold `</caption>` too, but what follows it is no line of the table. */
const CAPTION_END = /<\/caption>(?=\n(?: {2}<(?:colgroup|thead|tbody|tfoot)[ >]|<\/table>))/u

/** The content of the caption of a table in its HTML, or null. */
export function tableCaption(html: string): { at: number, text: string } | null {
  const open = html.indexOf('>') + 1
  if (!html.startsWith('\n  <caption', open)) return null
  const at = html.indexOf('>', open) + 1
  const length = html.slice(at).search(CAPTION_END)
  return length < 0 ? null : { at, text: html.slice(at, at + length) }
}

/** Table tags inside a cell belong to its content, except the end tag of the cell. */
class TableReader {
  readonly groups: { name: string, open: string, from: number, rows: RowHtml[] }[] = []
  /** The start of the closing tag of the table, once it is read. */
  end = -1
  private readonly html: string
  private depth = 1
  private inGroup = false
  private row: { from: number, open: string, cells: string[], at: number, exact: boolean } | null = null
  private cell: { from: number, name: string } | null = null

  constructor(html: string) { this.html = html }

  /** False for a tag that no table of ours has at its place. */
  tag(name: string, closes: boolean, from: number, to: number): boolean {
    if (name === 'table') return this.table(closes, from)
    if (this.depth !== 1) return this.depth > 1
    if (name === 'td' || name === 'th') return this.cellTag(name, closes, from, to)
    if (this.cell !== null) return true
    return name === 'tr' ? this.rowTag(closes, from, to) : this.groupTag(name, closes, from, to)
  }

  private table(closes: boolean, from: number): boolean {
    this.depth += closes ? -1 : 1
    if (this.depth === 0) this.end = from
    return this.depth > 0 ? this.cell !== null : this.depth === 0 && !this.inGroup
  }

  private groupTag(name: string, closes: boolean, from: number, to: number): boolean {
    if (this.row !== null || this.inGroup !== closes) return false
    this.inGroup = !closes
    if (!closes) this.groups.push({ name, open: this.html.slice(from, to), from, rows: [] })
    return true
  }

  private rowTag(closes: boolean, from: number, to: number): boolean {
    const row = this.row
    if (!closes) {
      if (row !== null || !this.inGroup) return false
      this.row = { from, open: this.html.slice(from, to), cells: [], at: to, exact: true }
      return true
    }
    if (row === null) return false
    this.groups.at(-1)!.rows.push({ html: this.html.slice(row.from, to), open: row.open,
      cells: row.exact && row.at === from ? row.cells : null })
    this.row = null
    return true
  }

  private cellTag(name: string, closes: boolean, from: number, to: number): boolean {
    const { row, cell } = this
    if (row === null) return false
    if (cell === null) {
      if (closes || row.at !== from) row.exact = false
      if (!closes) this.cell = { from, name }
    } else if (closes && cell.name === name) {
      row.cells.push(this.html.slice(cell.from, to))
      row.at = to
      this.cell = null
    }
    return true
  }
}

function readTable(html: string): TableReader | null {
  const caption = tableCaption(html)
  const from = caption === null ? html.indexOf('>') + 1 : caption.at + caption.text.length
  if (!html.startsWith('<table')) return null
  const reader = new TableReader(html)
  TABLE_TAG.lastIndex = from
  for (let found = TABLE_TAG.exec(html); found !== null; found = TABLE_TAG.exec(html)) {
    const to = found.index + found[0].length
    if (!reader.tag(found[2]!.toLowerCase(), found[1] === '/', found.index, to)) return null
  }
  return reader.end < 0 ? null : reader
}

/** The groups of a table that are written: an empty one is not (C2-H-055). */
export function writtenGroups(table: TableNode): TableGroup[] {
  return table.children.filter((part): part is TableGroup => part.type !== 'comment' && part.children.some(isRow))
}

export function isRow(node: Node | undefined): node is Extract<Node, { type: 'table_row' }> {
  return node?.type === 'table_row'
}

/** The parts of `html`, or null where they are not those of `table`, as with raw HTML that ends a row or the table. */
export function tableHtml(table: TableNode, html: string): TableHtml | null {
  const read = readTable(html)
  const nodes = writtenGroups(table)
  if (read === null || read.groups.length !== nodes.length) return null
  const groups: GroupHtml[] = []
  for (const [at, node] of nodes.entries()) {
    const { name, open, rows } = read.groups[at]!
    const own = node.children.filter(isRow)
    if (name !== ELEMENTS[node.type] || rows.length !== own.length) return null
    groups.push({ node, open, rows: rows.map((row, index) =>
      row.cells?.length === own[index]!.children.filter((cell) => cell.span === undefined).length ? row : { ...row, cells: null }) })
  }
  const first = read.groups[0]?.from ?? read.end
  return { start: html.slice(0, html.lastIndexOf('\n', first) + 1), groups, end: html.slice(read.end) }
}

export function groupHtml({ node, open }: GroupHtml, rows: readonly string[]): string {
  return `  ${open}\n${rows.map((row) => `    ${row}\n`).join('')}  </${ELEMENTS[node.type]}>\n`
}

/** A whole row on one side only. */
export function markedRow({ html, open, cells }: RowHtml, kind: 'old' | 'new'): string {
  return cells === null ? markRowCells(html, kind) : `${open}${cells.map((cell) => markedCell(cell, kind)).join('')}</tr>`
}
