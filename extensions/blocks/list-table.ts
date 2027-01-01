import { blockIndent, relativeBlocks } from '../../src/extensions/block-indent.ts'
import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import type { Attrs, Block, ExtensionClaim, ExtensionDefinition, ExtensionRenderer, ExtensionRenderHost, ListItemNode, ListNode, Node } from '../../src/index.ts'
import { type ColumnLists, readColumnLists } from '../../src/ast-table.ts'
import { percentageText } from '../../src/decimal.ts'
import { countValue } from '../../src/lines.ts'
import { attrValue, authorAttrs, withStyle } from '../common/attrs.ts'
import { nodeFallback } from '../../src/extensions/node-fallback.ts'
import { element, fragment, type OutputAttribute, type OutputNode, text } from '../../src/extensions/output.ts'

interface Cell {
  item: ListItemNode
  marker: '<' | '^' | null
  rowspan: number
  colspan: number
  skip: boolean
}

interface TableData {
  rows: Cell[][]
  rowHeads: boolean[]
  title: Node[]
  label: string | undefined
  attrs: Attrs | undefined
}

function rowCells(row: ListItemNode): ListItemNode[] | null {
  // C2-X-078: a row item holds one list and nothing else.
  if (row.children.length !== 1 || row.children[0]?.type !== 'list') return null
  const items = row.children[0].children
  return items.length === 0 ? null : items
}

function tableList(body: Block[]): ListNode | null {
  if (body.length !== 1 || body[0]?.type !== 'list') return null
  if (body[0].children.length === 0 || body[0].children.length > 10_000) return null
  let total = 0
  let width = 0
  for (const row of body[0].children) {
    const cells = rowCells(row)
    if (cells === null || cells.length === 0) return null
    total += cells.length
    width = Math.max(width, cells.length)
    if (total > 100_000 || width * body[0].children.length > 100_000) return null
  }
  return body[0]
}

function transform(claim: ExtensionClaim) {
  if (claim.form !== 'div') return null
  const list = tableList(claim.body)
  if (list === null) return null
  const title = claim.node.title ?? []
  const label = claim.node.groupLabel
  return { type: 'block_extension' as const, name: 'carve.listTable', version: '1', children: [],
    slots: { rows: [list], caption: title }, fallback: structuredClone(claim.body),
    ...(label === undefined ? {} : { props: { label } }) }
}

export const listTableExtension: ExtensionDefinition = {
  name: 'carve.listTable', version: '1', matcher: { form: 'div', name: 'list-table' },
  props: { label: 'string' }, slots: { rows: { kind: 'block', minItems: 1 }, caption: { kind: 'inline', optional: true } },
  children: 'none', transform,
}

function headerCount(attrs: Attrs | undefined, key: string): number {
  // C2-X-078: a decimal integer above 0; any other value, the empty one included, has no effect.
  const value = attrValue(attrs, key)
  if (value === undefined || !/^[0-9]+$/.test(value)) return 0
  // C2-B-210: the size cap of the counts of a pipe table, past the 100,000 cells of a list table.
  return countValue(value)
}

function marker(item: ListItemNode): '<' | '^' | null {
  if (item.attrs !== undefined || item.children.length !== 1 || item.children[0]?.type !== 'paragraph') return null
  const inlines = item.children[0].children
  if (inlines.length !== 1 || inlines[0]?.type !== 'text') return null
  // C2-X-076: only a text node is a mark; a literal-text span `!`<`` is a cell holding `<`.
  const value = inlines[0].value
  return value === '^' || value === '<' ? value : null
}

function extract(node: Parameters<NonNullable<ExtensionRenderer['render']>>[0]): TableData | null {
  const list = node.slots?.['rows']?.[0]
  if (list?.type !== 'list') return null
  const rows: Cell[][] = []
  const rowHeads: boolean[] = []
  for (const row of list.children) {
    const items = rowCells(row)
    if (items === null) return null
    rowHeads.push(attrValue(items[0]?.attrs, 'header-row') !== undefined)
    rows.push(items.map((item) => ({ item, marker: marker(item), rowspan: 1, colspan: 1, skip: false })))
  }
  return { rows, rowHeads, title: node.slots?.['caption'] ?? [],
    label: typeof node.props?.['label'] === 'string' ? node.props['label'] : undefined,
    attrs: node.attrs }
}

function bodyBoundaries(rowHeads: boolean[], start: number, end: number): number[] {
  const boundaries = [start]
  let hasData = false
  for (let row = start; row < end; row++) {
    if (rowHeads[row] && hasData) {
      boundaries.push(row)
      hasData = false
    }
    if (!rowHeads[row]) hasData = true
  }
  boundaries.push(end)
  return boundaries
}

function groupIds(count: number, head: number, foot: number, boundaries: number[]): number[] {
  const ids: number[] = []
  for (let row = 0; row < count; row++) {
    if (row < head) ids.push(0)
    else if (row >= count - foot) ids.push(boundaries.length)
    else ids.push(boundaries.findIndex((end) => end > row))
  }
  return ids
}

function resolveSpans(rows: Cell[][], groups: number[]): void {
  const occupied: Array<Array<Cell | undefined>> = []
  for (let row = 0; row < rows.length; row++) {
    const above = occupied[row - 1] ?? []
    const current: Array<Cell | undefined> = []
    const sameGroup = row > 0 && groups[row] === groups[row - 1]
    for (let col = 0; col < (rows[row]?.length ?? 0); col++) {
      const cell = rows[row]?.[col]
      if (cell === undefined) continue
      // C2-X-076: a `<` whose left cell a row span covers from above joins nothing.
      const left = col > 0 && rows[row]?.[col - 1]?.marker === '^' && current[col - 1] !== rows[row]?.[col - 1]
        ? undefined : current[col - 1]
      current[col] = mergeCell(cell, left, above[col], sameGroup)
    }
    occupied.push(current)
  }
}

function mergeCell(cell: Cell, left: Cell | undefined, up: Cell | undefined, sameGroup: boolean): Cell {
  if (cell.marker === '<' && left !== undefined) {
    cell.skip = true
    left.colspan += 1
    return left
  }
  if (cell.marker === '^' && sameGroup && up !== undefined && up.colspan === 1) {
    cell.skip = true
    up.rowspan += 1
    return up
  }
  return cell
}

/** Writes the table lines; each line break is followed by the indent of the block (C2-H-042). */
class Lines {
  readonly nodes: OutputNode[] = []
  readonly indent: string
  constructor(indent: string) { this.indent = indent }
  break(extra = ''): void { this.nodes.push(text(`\n${this.indent}${extra}`)) }
}

function cellContent(item: ListItemNode, host: ExtensionRenderHost): OutputNode[] {
  if (item.children.length === 1 && item.children[0]?.type === 'paragraph') return [host.inlines(item.children[0].children)]
  // An empty cell is handed over too: the profile may have emptied it (C2-X-036).
  if (item.children.length === 0) return [relativeBlocks(host, item.children)]
  // A cell of several blocks writes them at the depth of the table, one line after another.
  return item.children.flatMap((block, at) => at === 0 ? [relativeBlocks(host, [block])]
    : [text('\n'), relativeBlocks(host, [block])])
}

const CELL_ALIGNS = ['left', 'right', 'center']
const CELL_VALIGNS = ['top', 'middle', 'bottom', 'baseline']

/** C2-X-078: a cell value read as C2-H-015 reads `align`; another value is no mark. */
function cellMark(value: string | undefined, allowed: readonly string[]): string | undefined {
  if (value === undefined) return undefined
  const folded = value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  return allowed.includes(folded) ? folded : undefined
}

function cellStyle(cell: Cell, col: number, columns: ColumnLists): string {
  const h = cellMark(attrValue(cell.item.attrs, 'align'), CELL_ALIGNS) ?? columns.aligns?.[col]
  const v = cellMark(attrValue(cell.item.attrs, 'valign'), CELL_VALIGNS) ?? columns.valigns?.[col]
  return `${h === undefined ? '' : `text-align: ${h};`}${h !== undefined && v !== undefined ? ' ' : ''}` +
    `${v === undefined ? '' : `vertical-align: ${v};`}`
}

function cellOutput(cell: Cell, col: number, row: number, head: number, headCols: number, rowHead: boolean,
  columns: ColumnLists, host: ExtensionRenderHost): OutputNode[] {
  if (cell.skip) return []
  const heading = row < head || rowHead || col < headCols || attrValue(cell.item.attrs, 'header') !== undefined
  const attributes: OutputAttribute[] = heading ? [['scope', row < head || rowHead ? 'col' : 'row']] : []
  if (cell.rowspan > 1) attributes.push(['rowspan', String(cell.rowspan)])
  if (cell.colspan > 1) attributes.push(['colspan', String(cell.colspan)])
  attributes.push(...authorAttrs(withStyle(cell.item.attrs, cellStyle(cell, col, columns)),
    ['rowspan', 'colspan', 'scope', 'header', 'header-row', 'align', 'valign'], cell.item, host))
  return [element(heading ? 'th' : 'td', attributes, cellContent(cell.item, host))]
}

function rowOutput(lines: Lines, cells: Cell[], row: number, head: number, headCols: number, rowHead: boolean, width: number,
  columns: ColumnLists, host: ExtensionRenderHost): void {
  const content = cells.flatMap((cell, col) => cellOutput(cell, col, row, head, headCols, rowHead, columns, host))
  for (let at = cells.length; at < width; at++) content.push(element('td'))
  const annotation = cells[0] === undefined ? [] : host.attributes(cells[0].item, { block: true, bare: true })
  lines.nodes.push(element('tr', annotation, content))
}

function groupOutput(lines: Lines, table: TableData, start: number, end: number, name: string, head: number, headCols: number,
  width: number, columns: ColumnLists, host: ExtensionRenderHost): void {
  if (start >= end) return
  const first = table.rows[start]?.[0]?.item
  const group = new Lines(lines.indent)
  for (const [offset, cells] of table.rows.slice(start, end).entries()) {
    const row = start + offset
    group.break('    ')
    rowOutput(group, cells, row, head, headCols, table.rowHeads[row] ?? false, width, columns, host)
  }
  group.break('  ')
  lines.break('  ')
  lines.nodes.push(element(name, first === undefined ? [] : host.attributes(first, { block: true, bare: true }), group.nodes))
}

/** C2-H-152: one `<col>` per column once any column of the table has a width. */
function columnsOutput(lines: Lines, widths: number[] | null, count: number): void {
  if (widths === null || count === 0) return
  const group = new Lines(lines.indent)
  for (let at = 0; at < count; at++) {
    const width = widths[at]
    group.break('    ')
    group.nodes.push(element('col', width === undefined ? [] : [['style', `width: ${percentageText(width)}%;`]]))
  }
  group.break('  ')
  lines.break('  ')
  lines.nodes.push(element('colgroup', [], group.nodes))
}

export const listTableRenderer: ExtensionRenderer = { version: '1', render(node, host) {
  const table = extract(node)
  if (table === null) return nodeFallback(node, host)
  const head = Math.min(headerCount(table.attrs, 'header-rows'), table.rows.length)
  const foot = Math.min(headerCount(table.attrs, 'footer-rows'), table.rows.length - head)
  const headCols = headerCount(table.attrs, 'header-cols')
  const width = Math.max(...table.rows.map((row) => row.length))
  const bodyEnd = table.rows.length - foot
  const boundaries = bodyBoundaries(table.rowHeads, head, bodyEnd)
  resolveSpans(table.rows, groupIds(table.rows.length, head, foot, boundaries))
  const indent = blockIndent(host)
  const label = table.label === undefined || table.label === '' ? null
    : [element('p', [['class', 'div-label']], [text(table.label)]), text(`\n${indent}`)]
  const columns = readColumnLists((name) => attrValue(table.attrs, name) ?? null)
  const consumed = ['header-rows', 'header-cols', 'footer-rows', 'aligns', 'valigns', 'widths']
  if (host.sourceLines) consumed.push('data-source-line')
  const lines = new Lines(indent)
  if (table.title.length > 0) {
    lines.break('  ')
    lines.nodes.push(element('caption', [], [host.inlines(table.title)]))
  }
  columnsOutput(lines, columns.widths, width)
  groupOutput(lines, table, 0, head, 'thead', head, headCols, width, columns, host)
  for (const [index, start] of boundaries.slice(0, -1).entries()) {
    groupOutput(lines, table, start, boundaries[index + 1] ?? start, 'tbody', head, headCols, width, columns, host)
  }
  groupOutput(lines, table, bodyEnd, table.rows.length, 'tfoot', head, headCols, width, columns, host)
  lines.break()
  const output = element('table', [...authorAttrs(table.attrs, consumed, node, host), ...host.attributes(node, { block: true, bare: true })],
    lines.nodes)
  return label === null ? output : fragment([...label, output])
} }

/** `::: list-table` with its renderer, in both channels. */
export function listTable(): ExtensionBundle {
  return { extensions: [listTableExtension], renderers: { 'carve.listTable': { ...listTableRenderer, buildTime: listTableRenderer.render! } } }
}
