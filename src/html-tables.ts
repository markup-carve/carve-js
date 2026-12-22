// The tables of spec/0.2/html.md: groups, rows and cells (C2-H-055 to C2-H-058), columns (C2-H-152) and the keys a
// table reads (C2-H-153).
import { rendererOrigin } from './resolve-extension.ts'
import {
  type Block, type CellParagraphNode, type Node, type TableBodyNode, type TableCellNode, type TableColumnNode, type TableFootNode,
  type TableHeadNode, type TableNode, type TableRowNode,
} from './ast.ts'
import { attributes, type BlockWriter, type ContentWriter, type Pair, type Render } from './html-attributes.ts'
import { captionLine, isTextParagraph, line, paragraphHtml, tag, visibleBlocks, writeBlocks } from './html-block-core.ts'
import { inlineHtml } from './html-inline.ts'
import { headMarks } from './resolve-columns.ts'
import { ageCovered, skipCovered, type MarkedTableGrid } from './table-grid.ts'
import { percentageText } from './decimal.ts'

type TableGroup = TableHeadNode | TableBodyNode | TableFootNode

/** A CSS keyword: ASCII letters and hyphens, so a value cannot close its declaration or add another. */
function isCssKeyword(value: string): boolean {
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at) | 32
    if ((code < 97 || code > 122) && value.charCodeAt(at) !== 45) return false
  }
  return value !== ''
}

/** C2-B-213: each axis on its own: the mark of the cell, then that of the head cell of its column, then the column. */
function cellStyle(cell: TableCellNode, column: TableColumnNode | undefined, headValign: string | undefined): string {
  const align = cell.align ?? column?.resolvedAlign ?? column?.align
  const valign = cell.valign ?? column?.resolvedValign ?? headValign ?? column?.valign
  let declarations = align === undefined ? '' : `text-align: ${align};`
  // A supplied tree may hold any string here, so the value is checked before it enters the declaration.
  if (valign !== undefined && isCssKeyword(valign)) declarations += `${declarations === '' ? '' : ' '}vertical-align: ${valign};`
  return declarations
}

function isCellParagraph(block: Block | CellParagraphNode): block is CellParagraphNode {
  return block.type === 'cell_paragraph'
}

/**
 * C2-H-200: a cell of blocks, which only an imported or supplied tree holds, writes each paragraph with `<p>`. One
 * paragraph stays on the row line; any other cell is laid out as an item with more blocks (C2-H-007), its blocks one
 * level deeper than the row at `level` and the closing tag at the indent of the row.
 */
function* cellContent(r: Render, cell: TableCellNode, level: number): ContentWriter<string> {
  const blocks = cell.children
  if (blocks.every(isCellParagraph)) {
    const parts: string[] = []
    for (const block of blocks) parts.push(yield { content: block.children })
    return parts.join(' ')
  }
  const visible = visibleBlocks(r, blocks)
  const first = visible[0]
  const open = isTextParagraph(first) ? paragraphHtml(r, first, yield { content: first.children }) : ''
  const rest = open === '' ? visible : visible.slice(1)
  if (rest.length === 0) return open
  // Keep the host, note reachability and ID allocator shared with the row.
  const { out, count } = r
  r.out = ''
  r.count = 0
  try {
    yield* writeBlocks(r, rest, level + 1)
    return `${open}${r.out}\n${'  '.repeat(level)}${r.directiveBody?.indent ?? ''}`
  } finally {
    r.out = out
    r.count = count
  }
}

// C2-H-058: the spans of a cell come from its counts alone; an authored key of either name is never written.
const SPAN_KEYS: readonly string[] = ['rowspan', 'colspan']

/** C2-H-056 to C2-H-058. */
function cellHtml(
  r: Render, cell: TableCellNode, column: TableColumnNode | undefined, headValign: string | undefined, inHead: boolean,
  level: number, rowHead = false,
): string | ContentWriter<string> {
  // C2-H-056: a cell in the first `rowHeadColumns` columns of a body is written as a header cell.
  const header = cell.header || rowHead
  const name = header ? 'th' : 'td'
  const written = cellAttributes(r, cell, column, headValign, header, inHead)
  const blocks = cell.children
  if (r.activeExtensions === undefined && blocks.every(isCellParagraph)) {
    const html = blocks.map((block) => inlineHtml(r, block.children)).join(' ')
    return `<${name}${written}>${html}</${name}>`
  }
  return cellWithContent(r, cell, level, name, written)
}

function cellAttributes(
  r: Render, cell: TableCellNode, column: TableColumnNode | undefined, headValign: string | undefined, header: boolean, inHead: boolean,
): string {
  const structural: Pair[] = []
  const rowspan = cell.rowspan
  if (rowspan !== undefined && rowspan > 1) structural.push(['rowspan', String(rowspan)])
  const colspan = cell.colspan
  if (colspan !== undefined && colspan > 1) structural.push(['colspan', String(colspan)])
  if (header) structural.push(['scope', cell.scope ?? (inHead ? 'col' : 'row')])
  else if (cell.scope !== undefined) structural.push(['scope', cell.scope])
  if (cell.headerIds !== undefined) structural.push(['headers', cell.headerIds.join(' ')])
  const style = cellStyle(cell, column, headValign)
  return attributes(r, cell, style === '' ? { structural, withheld: SPAN_KEYS } : { structural, style, withheld: SPAN_KEYS })
}

function* cellWithContent(r: Render, cell: TableCellNode, level: number, name: string, written: string): ContentWriter<string> {
  return `<${name}${written}>${yield* cellContent(r, cell, level)}</${name}>`
}

/** The columns of a table, and the vertical mark each takes from the head (C2-B-213). */
interface TableLayout {
  columns: readonly TableColumnNode[]
  headValign: (string | undefined)[]
  /** The `rowHeadColumns` of the body being written (C2-B-230). */
  rowHeads: number
  /** The column of each cell in a table with span marks, and the index of the next row to write. */
  grid: MarkedTableGrid | undefined
  row: number
}

/** A marked row carries its own span placeholders. */
function columnWidth(marked: boolean, colspan: number): number {
  return marked ? 1 : colspan
}

/**
 * The cells of one row with their columns. A row with span marks holds one cell per column
 * (C2-A-092); a row with counts alone covers the positions its counts give (C2-A-093).
 */
function* rowHtml(
  r: Render, row: TableRowNode, layout: TableLayout, covered: number[], inHead: boolean, level: number,
): ContentWriter<string> {
  const cells = row.children
  const grid = layout.grid
  if (grid !== undefined) {
    return `<tr${tag(r, row)}>${yield* markedRowHtml(r, cells, grid, layout, inHead, level)}</tr>`
  }
  const marked = cells.some((cell) => cell.span !== undefined)
  let html = ''
  let column = 0
  for (const cell of cells) {
    if (!marked) column = skipCovered(covered, column)
    const colspan = cell.colspan ?? 1
    if (cell.span === 'rowspan') {
      // A marked row names its covered columns explicitly, so consume the prior row span here.
      covered[column] = Math.max(0, (covered[column] ?? 0) - 1)
    } else if (cell.span === undefined) {
      const part = cellHtml(r, cell, layout.columns[column], layout.headValign[column], inHead, level, column < layout.rowHeads)
      html += typeof part === 'string' ? part : yield* part
      const below = (cell.rowspan ?? 1) - 1
      for (let more = 0; more < colspan; more++) covered[column + more] = below
    }
    column += columnWidth(marked, colspan)
  }
  if (!marked) ageCovered(covered, column)
  return `<tr${tag(r, row)}>${html}</tr>`
}

function* markedRowHtml(
  r: Render, cells: readonly TableCellNode[], grid: MarkedTableGrid, layout: TableLayout, inHead: boolean, level: number,
): ContentWriter<string> {
  const row = layout.row++
  let html = ''
  for (let at = 0; at < cells.length; at++) {
    const cell = cells[at]
    if (cell === undefined || cell.span !== undefined) continue
    const column = grid.column(row, at)
    const part = cellHtml(r, cell, layout.columns[column], layout.headValign[column], inHead, level, column < layout.rowHeads)
    html += typeof part === 'string' ? part : yield* part
  }
  return html
}

function* writeRows(r: Render, layout: TableLayout, group: TableGroup, level: number, covered: number[]): BlockWriter {
  for (const row of group.children) {
    if (row.type === 'table_row') line(r, level, yield* rowHtml(r, row, layout, covered, group.type === 'table_head', level))
  }
}

function isRow(row: Node): row is TableRowNode {
  return row.type === 'table_row'
}

const GROUP_ELEMENTS: Readonly<Record<TableGroup['type'], string>> = { table_head: 'thead', table_body: 'tbody', table_foot: 'tfoot' }

function isGroup(node: TableNode['children'][number]): node is TableGroup {
  return node.type !== 'comment'
}

function* writeGroups(r: Render, layout: TableLayout, groups: readonly TableGroup[], level: number): BlockWriter {
  for (const group of groups) {
    // C2-H-055: an empty group is not written.
    if (!group.children.some(isRow)) continue
    const name = GROUP_ELEMENTS[group.type]
    layout.rowHeads = group.type === 'table_body' ? group.rowHeadColumns ?? 0 : 0
    line(r, level, `<${name}${tag(r, group)}>`)
    yield* writeRows(r, layout, group, level + 1, [])
    line(r, level, `</${name}>`)
  }
}

/** C2-H-152: one `<col>` per column when at least one column has a width. */
function writeColumnGroup(r: Render, columns: readonly TableColumnNode[], level: number): void {
  if (!columns.some((column) => column.width !== undefined)) return
  line(r, level, '<colgroup>')
  for (const column of columns) {
    const width = column.width
    line(r, level + 1, width === undefined ? '<col>' : `<col style="width: ${percentageText(width)}%;">`)
  }
  line(r, level, '</colgroup>')
}

const TABLE_KEYS = ['aligns', 'valigns', 'widths', 'header-rows', 'footer-rows', 'body-rows', 'body-header-rows', 'body-header-cols']

/** C2-H-153: the five keys a table reads are no HTML attributes, consumed or kept in `attrs` (C2-B-227). */
function withoutTableKeys(node: TableNode): TableNode {
  const keyValues = node.attrs?.keyValues
  if (keyValues === undefined || !keyValues.some(([key]) => TABLE_KEYS.includes(key.toLowerCase()))) return node
  return { ...node, attrs: { ...node.attrs, keyValues: keyValues.filter(([key]) => !TABLE_KEYS.includes(key.toLowerCase())) } }
}

export function* table(r: Render, node: TableNode, level: number): BlockWriter {
  line(r, level, `<table${tag(r, withoutTableKeys(node))}>`)
  const caption = node.caption
  if (caption !== undefined) yield* captionLine(r, caption, 'caption', level + 1)
  const grid = r.resolution.tableGrids.get(rendererOrigin(node))
  const layout: TableLayout = { columns: node.columns, headValign: headMarks(node, 'valign', grid), rowHeads: 0, grid, row: 0 }
  writeColumnGroup(r, layout.columns, level + 1)
  yield* writeGroups(r, layout, node.children.filter(isGroup), level + 1)
  line(r, level, '</table>')
}
