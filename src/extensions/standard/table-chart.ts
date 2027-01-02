import {
  type Block, type BlockExtensionNode, type CaptionNode, type DocumentNode, type Inline, type InlineExtensionNode,
  type Node, type ParagraphNode, type SpanNode, type TableCellNode, type TableNode, type TableRowNode, walkLists,
} from '../../ast.ts'
import { blockText, taskText, writtenText } from '../../ast-text.ts'
import { cloneTree } from '../../clone.ts'
import { CarveOptionError } from '../../options.ts'
import { renderDestination } from '../../resolve-extension.ts'
import { carryNodeMarks, SNIPPET_CARRIERS, SNIPPET_WRAPPERS } from '../../snippet-marks.ts'
import { declare, walkView } from '../apparatus.ts'
import { blockIndent, relativeBlocks } from '../block-indent.ts'
import { coreFallback } from '../core-fallback.ts'
import { pairOf } from '../navigation/common.ts'
import { element, type OutputAttribute, type OutputNode, raw, text } from '../output.ts'
import { reportCoreOutput } from '../render-report.ts'
import { restyled } from '../restyled.ts'
import type { ExtensionDefinition, ExtensionRenderer, ExtensionRenderHost } from '../types.ts'
import { bundleOf, type ExtensionBundle } from './bundle.ts'
import { type DiagramBuilder, jsonScript, namedAttributes } from './fenced-render.ts'

const NAME = 'carve.tableChart'
const CHART_TYPES: readonly string[] = ['bar', 'line', 'pie']
// The JSON number grammar without an exponent, so the authored digits are copied as they are.
const PLAIN_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/
const FIGURE_KEYS: ReadonlySet<string> = new Set(['lang', 'dir'])
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g

export interface TableChartOptions {
  /** C2-X-052: draws the chart in static mode from its Chart.js JSON; without it static mode writes the table alone. */
  build?: DiagramBuilder
  /** Whether the table stands open below the chart or in a collapsed `<details>`. Default `visible`. */
  table?: 'visible' | 'details'
  /** The `<summary>` of the `<details>`. Default `Data table`. */
  summary?: string
}

interface Refusal { node: Node, reason: string }

interface Rows {
  head: TableRowNode[]
  body: TableRowNode[]
  /** Every row in document order, those of the foot among them. */
  all: TableRowNode[]
}

function rowsOf(table: TableNode): Rows {
  const rows: Rows = { head: [], body: [], all: [] }
  for (const group of table.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      rows.all.push(row)
      // `body-header-rows` makes header rows that stand in a body.
      if (group.type === 'table_head' || group.type === 'table_body' && row.children.every((cell) => cell.header)) rows.head.push(row)
      else if (group.type === 'table_body') rows.body.push(row)
    }
  }
  return rows
}

function isMerged(cell: TableCellNode): boolean {
  return cell.span !== undefined || (cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1
}

/** Whether the span only carries what its snippet use needs: the language of the definition, or the marks of `roundtrip`. */
function wrapsSnippet(node: Inline): node is SpanNode {
  if (node.type !== 'span' || node.attrs !== undefined) return false
  return SNIPPET_CARRIERS.has(node) || SNIPPET_WRAPPERS.has(node)
}

/** The text of inline content that is text alone, also where the span of a snippet use holds it. */
function bareInlines(nodes: readonly Inline[]): string | undefined {
  let value = ''
  for (const node of nodes) {
    const part = node.type === 'text' ? node.value
      : wrapsSnippet(node) ? bareInlines(node.children) : undefined
    if (part === undefined) return undefined
    value += part
  }
  return value
}

/** The text of a cell that holds text alone; markup such as a deletion would make the value a guess. */
function bareText(cell: TableCellNode): string | undefined {
  let value = ''
  for (const block of cell.children) {
    const part = block.type === 'cell_paragraph' ? bareInlines(block.children) : undefined
    if (part === undefined) return undefined
    value += part
  }
  return value
}

/** The plain text of a cell without the controls the table does not show either (C2-H-172). */
function nameText(cell: TableCellNode): string {
  const parts = cell.children.map((block) => block.type === 'cell_paragraph' ? writtenText(block.children) : taskText([block]))
  return parts.join(' ').replace(BIDI_CONTROLS, '')
}

function badName(cell: TableCellNode): string | undefined {
  return nameText(cell).trim() === '' ? 'has no text for the chart' : undefined
}

function badValue(cell: TableCellNode): string | undefined {
  const value = bareText(cell)
  if (value === '') return 'is empty'
  return value !== undefined && PLAIN_NUMBER.test(value) ? undefined : 'is not a plain number'
}

/** What the conditions of the renderer compare each row with (C2-X-091). */
interface Shape {
  type: string
  header: TableRowNode | undefined
  /** Every header row after the first. */
  extra: ReadonlySet<TableRowNode>
  body: ReadonlySet<TableRowNode>
}

function rowReason(row: TableRowNode, number: number, { header, extra, body }: Shape): string | undefined {
  if (extra.has(row)) return 'the table has more than one header row'
  if (row === header) return row.children.length < 2 ? 'the table has no data column' : undefined
  return header !== undefined && body.has(row) && row.children.length !== header.children.length
    ? `row ${number} has another number of cells than the header row` : undefined
}

function cellReason(cell: TableCellNode, row: TableRowNode, column: number, { type, header, body }: Shape): string | undefined {
  if (isMerged(cell)) return 'is a merged cell'
  if (row === header) {
    if (type === 'pie' && column === 2) return 'is a second data column of a pie chart'
    return column > 0 ? badName(cell) : undefined
  }
  if (header === undefined || !body.has(row)) return undefined
  return column > 0 ? badValue(cell) : badName(cell)
}

/** C2-X-091: the first cell or row that breaks a condition, else the table. A row stands before its cells. */
function refusalOf(table: TableNode, type: string): Refusal | undefined {
  if (!CHART_TYPES.includes(type)) return { node: table, reason: `the chart type is not one of ${CHART_TYPES.join(', ')}` }
  const { head, body, all } = rowsOf(table)
  const shape: Shape = { type, header: head[0], extra: new Set(head.slice(1)), body: new Set(body) }
  for (const [at, row] of all.entries()) {
    const reason = rowReason(row, at + 1, shape)
    if (reason !== undefined) return { node: row, reason }
    for (const [column, cell] of row.children.entries()) {
      const broken = cellReason(cell, row, column, shape)
      if (broken !== undefined) return { node: cell, reason: `row ${at + 1}, column ${column + 1} ${broken}` }
    }
  }
  if (shape.header === undefined) return { node: table, reason: 'the table has no header row' }
  return body.length === 0 ? { node: table, reason: 'the table has no data row' } : undefined
}

function chartNode(table: TableNode): BlockExtensionNode {
  const copy = cloneTree(table)
  carryNodeMarks([table], [copy])
  // C2-A-224: the id a host gave a node stays unique.
  delete copy.id
  walkLists(copy, (nodes, at) => {
    const node = nodes[at]
    if (node !== undefined) delete node.id
    return true
  }, [], true)
  const node: BlockExtensionNode = { type: 'block_extension', name: NAME, version: '1', children: [], slots: { table: [table] },
    fallback: coreFallback([copy], true) }
  if (table.pos !== undefined) node.pos = table.pos
  return node
}

const definition: ExtensionDefinition = { name: NAME, version: '1', props: {}, slots: { table: { kind: 'block' } }, children: 'none' }

function transform(view: DocumentNode): DocumentNode {
  let found = false
  walkView(view, (node, parent) => {
    // C2-N-090: a definition renders nothing, so its tables count where a use copies them.
    if (node.type === 'snippet_definition') return false
    // The letter of a panel belongs to a table that is a direct child of the group.
    if (node.type !== 'table' || parent.type === 'figure_group' || pairOf(node, 'chart') === undefined) return undefined
    found = true
    return chartNode(node)
  })
  if (found) declare(view, [definition])
  return view
}

/** The Chart.js configuration. Text enters it as string values only, never as a key. */
function chartJson(table: TableNode, type: string): string {
  const { head, body } = rowsOf(table)
  const labels = body.flatMap((row) => row.children.slice(0, 1).map((cell) => JSON.stringify(nameText(cell))))
  const datasets = (head[0]?.children ?? []).slice(1).map((cell, at) => {
    const values = body.flatMap((row) => row.children.slice(at + 1, at + 2).map(bareText))
    return `{"label":${JSON.stringify(nameText(cell))},"data":[${values.join(',')}]}`
  })
  return `{"type":${JSON.stringify(type)},"data":{"labels":[${labels.join(',')}],"datasets":[${datasets.join(',')}]}}`
}

/** A paragraph that the core writes as an image block; one whose reference has no definition is text. */
function isResolvedImage({ role, dir, children }: ParagraphNode): boolean {
  if (role !== 'image' || dir !== undefined) return false
  const image = children.find((child) => child.type === 'image')
  return image !== undefined && (image.key === undefined || renderDestination(image).href !== undefined)
}

/** C2-H-065: one paragraph is written bare, as in the caption of a table without the extension. */
function captionLines(caption: CaptionNode, host: ExtensionRenderHost, indent: string): OutputNode[] {
  const [first, ...rest] = caption.children.filter((block) => block.type !== 'comment')
  const inline = first?.type === 'paragraph' && rest.length === 0 && first.caption === undefined && !isResolvedImage(first)
  const body = inline ? [host.inlines(first.children)]
    : [text('\n'), relativeBlocks(host, caption.children, 2), text(`\n${indent}  `)]
  return [text(`\n${indent}  `), element('figcaption', [], body)]
}

function tableLines(table: Block, host: ExtensionRenderHost, indent: string, options: TableChartOptions): OutputNode[] {
  if (options.table !== 'details') return [text('\n'), relativeBlocks(host, [table], 1)]
  const open: OutputAttribute[] = host.mode === 'static' ? [['open', true]] : []
  return [text(`\n${indent}  `), element('details', open, [text(`\n${indent}    `),
    element('summary', [], [text(options.summary ?? 'Data table')]), text('\n'), relativeBlocks(host, [table], 2),
    text(`\n${indent}  `)])]
}

/** C2-H-062: the id, the language and the direction go on the figure, which holds the caption; the rest stays on the table. */
function splitTable(table: TableNode): { figure: TableNode, bare: TableNode } {
  const { id, classes, keyValues = [] } = table.attrs ?? {}
  const outer = keyValues.filter(([key]) => FIGURE_KEYS.has(key.toLowerCase()))
  const inner = keyValues.filter(([key]) => !FIGURE_KEYS.has(key.toLowerCase()))
  const figure = restyled(table, { ...(id === undefined ? {} : { id }), classes: ['chart-figure'], keyValues: outer })
  const bare = restyled(table, { ...(classes === undefined ? {} : { classes }), keyValues: inner })
  delete bare.caption
  delete bare.lang
  delete bare.dir
  return { figure, bare }
}

function renderChart(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost, options: TableChartOptions,
  draw: (json: string) => OutputNode): OutputNode {
  const table = node.slots?.['table']?.[0]
  if (table?.type !== 'table') throw new TypeError(`${NAME} holds one table`)
  // Checked here, not in the transform: a later transform may change the table, and a note without a use is not rendered.
  const type = pairOf(table, 'chart') ?? ''
  const refusal = refusalOf(table, type)
  if (refusal !== undefined) {
    reportCoreOutput(host, refusal.node, `${NAME} kept the table without a chart: ${refusal.reason}`)
    return relativeBlocks(host, [table])
  }
  const indent = blockIndent(host)
  const { figure, bare } = splitTable(table)
  const caption = table.caption
  const name = caption === undefined ? '' : blockText(caption.children).trim()
  const marker = element('div', namedAttributes(host, node, undefined, 'chart', name === '' ? 'chart' : name, false),
    [draw(chartJson(table, type))])
  return element('figure', host.attributes(figure, { block: true }), [
    ...(caption === undefined ? [] : captionLines(caption, host, indent)),
    text(`\n${indent}  `), marker, ...tableLines(bare, host, indent, options), text(`\n${indent}`)])
}

function checkOptions(options: TableChartOptions): void {
  for (const key of Object.keys(options)) if (!['build', 'table', 'summary'].includes(key)) {
    throw new CarveOptionError(key, 'unknown table chart option', 'unknown-option')
  }
  if (options.build !== undefined && typeof options.build !== 'function') throw new CarveOptionError('build', 'not a function')
  if (options.table !== undefined && options.table !== 'visible' && options.table !== 'details') {
    throw new CarveOptionError('table', 'not visible or details')
  }
  if (options.summary !== undefined && typeof options.summary !== 'string') throw new CarveOptionError('summary', 'not a string')
}

/** Draws a chart from each pipe table with the attribute `chart=bar`, `chart=line` or `chart=pie`; the table stays below it. */
export function tableChart(options: TableChartOptions = {}): ExtensionBundle {
  checkOptions(options)
  const build = options.build
  // C2-X-086: the JSON script and the build output are raw output, as for the `chart` fence.
  const renderer: ExtensionRenderer = {
    version: '1',
    trustedRaw: true,
    render: (node, host) => renderChart(node, host, options, jsonScript),
    ...(build === undefined ? {} : {
      buildTime: (node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost) =>
        renderChart(node, host, options, (json) => raw(build(json))),
    }),
  }
  return bundleOf({ ...definition, documentTransform: { transform } }, { [NAME]: renderer })
}
