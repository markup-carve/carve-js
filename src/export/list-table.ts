import {
  type Attrs, type Block, type BlockExtensionNode, captionOf, type DivNode,
  forEachSlot, type Inline, isNodeOfType, type ListItemNode, type ListNode, type Node, type NodeOfType, SOURCE_ORDER,
  type TableCellNode, type TableNode, type TableRowNode,
} from '../ast.ts'
import { readColumnLists } from '../ast-table.ts'

function value(attrs: Attrs | undefined, key: string): string | undefined {
  return attrs?.keyValues?.find(([name]) => name.toLowerCase() === key)?.[1]
}

function count(attrs: Attrs | undefined, key: string): number {
  const written = value(attrs, key)
  return written !== undefined && /^[0-9]+$/u.test(written) ? Number(written) : 0
}

function alignment(entry: string | undefined): 'left' | 'right' | 'center' | undefined {
  return entry === 'left' || entry === 'right' || entry === 'center' ? entry : undefined
}

// A cell is a span mark only as the bare `^` or `<`; an escaped `\^` spans two source bytes and stays text.
function span(item: ListItemNode, blocks: readonly Block[]): 'rowspan' | 'colspan' | undefined {
  if (item.attrs !== undefined || blocks.length !== 1 || blocks[0]?.type !== 'paragraph') return undefined
  const inlines = blocks[0].children
  const text = inlines.length === 1 && inlines[0]?.type === 'text' ? inlines[0] : undefined
  if (text === undefined || (text.pos !== undefined && text.pos.endOffset - text.pos.startOffset !== 1)) return undefined
  return text.value === '^' ? 'rowspan' : text.value === '<' ? 'colspan' : undefined
}

const spanSources = new WeakMap<TableCellNode, ListItemNode>()

/** The source item of a span mark converted into a temporary table cell. */
export function listTableSpanSource(cell: TableCellNode): ListItemNode | undefined {
  return spanSources.get(cell)
}

const sources = new WeakMap<Node, ListItemNode>()

/** The list item that a row or a cell of a converted list table is made from. */
export function listTableSource(node: Node): ListItemNode | undefined {
  return sources.get(node)
}

function cell(item: ListItemNode, blocks: Block[], header: boolean, mark: 'rowspan' | 'colspan' | undefined): TableCellNode {
  if (mark !== undefined) {
    const converted: TableCellNode = { type: 'table_cell', header: false, span: mark, children: [] }
    spanSources.set(converted, item)
    return converted
  }
  return flatCell(header, blocks)
}

/** A block whose caption or container a flattened cell loses. */
interface FlattenedLoss { node: Block, lost: 'caption' | 'container' }

const flattenedCells = new WeakMap<TableCellNode, readonly FlattenedLoss[]>()

/** What the line of a flattened cell loses, in source order. */
export function flattenedLosses(cell: TableCellNode): readonly FlattenedLoss[] {
  return flattenedCells.get(cell) ?? []
}

/** The parts that hold something, one space apart. */
function spaced(parts: readonly (readonly Inline[])[]): Inline[] {
  return parts.filter((part) => part.length > 0).flatMap((part, at): Inline[] =>
    at === 0 ? [...part] : [{ type: 'text', value: ' ' }, ...part])
}

/** The blocks as one line of inlines, a caption behind its block; `losses` takes what the line loses. */
function flatBlocks(children: readonly Block[], losses: FlattenedLoss[]): Inline[] | undefined {
  const inlines: Inline[] = []
  const add = (part: readonly Inline[] | undefined): boolean => {
    if (part === undefined) return false
    if (part.length > 0 && inlines.length > 0) inlines.push({ type: 'text', value: ' ' })
    inlines.push(...part)
    return true
  }
  for (const child of children) {
    const caption = captionOf(child)
    if (caption !== undefined) losses.push({ node: child, lost: 'caption' })
    if (!add(flatBlock(child, losses))) return undefined
    if (caption !== undefined && !add(flatBlocks(caption.children, losses))) return undefined
  }
  return inlines
}

function flatList(list: ListNode, losses: FlattenedLoss[]): Inline[] | undefined {
  const items = list.children.map(item => flatBlocks(item.children, losses))
  if (items.some(item => item === undefined)) return undefined
  return items.flatMap((item, index) => index === 0 ? item! : [{ type: 'text', value: ' ' }, ...item!])
}

/** The label of a container, in bold as outside a table. */
function flatLabel(label: string | undefined): Inline[] {
  return label === undefined || label === '' ? [] : [{ type: 'strong', children: [{ type: 'text', value: label }] }]
}

/** A list table in a cell, the same with and without the extension: its label, its cells, then its caption. */
function flatTable(node: BlockExtensionNode | DivNode, rows: ListNode, losses: FlattenedLoss[]): Inline[] | undefined {
  const cells = flatList(rows, losses)
  if (cells === undefined) return undefined
  const isDiv = node.type === 'div'
  const caption = isDiv ? node.title ?? [] : listTableCaption(node)
  if (caption.length > 0) losses.push({ node, lost: 'caption' })
  return spaced([flatLabel(isDiv ? node.groupLabel : listTableLabel(node)), cells, caption])
}

/** A div in a cell: its title and label in bold, as outside a table, then its blocks. */
function flatDiv(node: DivNode, losses: FlattenedLoss[]): Inline[] | undefined {
  losses.push({ node, lost: 'container' })
  const title: Inline[] = node.title === undefined || node.title.length === 0 ? [] : [{ type: 'strong', children: [...node.title] }]
  const content = flatBlocks(node.children, losses)
  return content === undefined ? undefined : spaced([title, flatLabel(node.groupLabel), content])
}

function flatBlock(block: Block, losses: FlattenedLoss[]): Inline[] | undefined {
  if (block.type === 'block_extension' || block.type === 'div') {
    const rows = listTableRows(block)
    if (rows !== undefined) return flatTable(block, rows, losses)
    return block.type === 'div' ? flatDiv(block, losses) : undefined
  }
  if (block.type === 'paragraph' || block.type === 'heading') return block.children
  if (block.type === 'code_block') {
    // The closing line ending writes no space before the next block of the cell, as 0.1.17.
    return [{ type: 'text', value: block.value.replace(/(?:\r\n|\r|\n)$/u, '').replace(/\r\n|\r|\n/gu, ' ') }]
  }
  if (block.type === 'list') return flatList(block, losses)
  if (block.type === 'block_quote' || block.type === 'section') return flatBlocks(block.children, losses)
  return undefined
}

function flatCell(header: boolean, children: Block[]): TableCellNode {
  const losses: FlattenedLoss[] = []
  const inlines = flatBlocks(children, losses)
  if (inlines === undefined || inlines.length === 0) return { type: 'table_cell', header, children }
  const flat: TableCellNode = { type: 'table_cell', header, children: [{ type: 'cell_paragraph', children: inlines }] }
  if (losses.length > 0) flattenedCells.set(flat, losses)
  return flat
}

interface RowEntry { item: ListItemNode, blocks: Block[] }

/** Every list in a row gives cells; any other block joins the cell before it (0.1.17). */
function rowEntries(row: ListItemNode): RowEntry[] | undefined {
  const entries: RowEntry[] = []
  for (const block of row.children) {
    if (block.type === 'list') for (const item of block.children) entries.push({ item, blocks: [...item.children] })
    else if (entries.length === 0) return undefined
    else entries.at(-1)!.blocks.push(block)
  }
  return entries.length === 0 ? undefined : entries
}

/**
 * C2-X-076: the span mark of each cell of a row that joins another cell; a mark that joins nothing is text. `single`
 * tells for each slot of a row whether the cell that covers it is one column wide.
 */
function joiningMarks(
  entries: readonly RowEntry[], above: readonly boolean[], startsGroup: boolean,
): { marks: ReturnType<typeof span>[], single: boolean[] } {
  const marks: ReturnType<typeof span>[] = []
  const single: boolean[] = []
  for (const [column, { item, blocks }] of entries.entries()) {
    const mark = span(item, blocks)
    const joins = mark === 'rowspan' ? !startsGroup && above[column] === true
      : mark === 'colspan' && column > 0 && marks[column - 1] !== 'rowspan'
    const widens = joins && mark === 'colspan'
    if (widens) single[column - 1] = false
    single.push(!widens)
    marks.push(joins ? mark : undefined)
  }
  return { marks, single }
}

/** Whether each row starts a group: the head, a body or the foot, as the HTML renderer of the extension splits them. */
function groupStarts(rowHeads: readonly boolean[], attrs: Attrs | undefined): boolean[] {
  const head = Math.min(count(attrs, 'header-rows'), rowHeads.length)
  const foot = rowHeads.length - Math.min(count(attrs, 'footer-rows'), rowHeads.length - head)
  let hasData = false
  return rowHeads.map((rowHead, index) => {
    const startsBody = index > head && index < foot && rowHead && hasData
    if (index >= head) hasData = !rowHead || (hasData && !startsBody)
    return index === 0 || index === head || index === foot || startsBody
  })
}

function rowsOf(outer: Node | undefined, attrs: Attrs | undefined): { rows: TableRowNode[], width: number } | undefined {
  if (outer?.type !== 'list' || outer.children.length === 0) return undefined
  const grid: RowEntry[][] = []
  for (const row of outer.children) {
    const entries = rowEntries(row)
    if (entries === undefined) return undefined
    grid.push(entries)
  }
  const headRows = count(attrs, 'header-rows')
  const headCols = count(attrs, 'header-cols')
  const rowHeads = grid.map((entries) => value(entries[0]?.item.attrs, 'header-row') !== undefined)
  const starts = groupStarts(rowHeads, attrs)
  let above: boolean[] = []
  let width = 0
  const rows = outer.children.map((row, index): TableRowNode => {
    const entries = grid[index] ?? []
    width = Math.max(width, entries.length)
    const { marks, single } = joiningMarks(entries, above, starts[index] === true)
    above = single
    const rowHead = index < headRows || rowHeads[index] === true
    const children = entries.map(({ item, blocks }, column) => {
      const header = rowHead || column < headCols || value(item.attrs, 'header') !== undefined
      const made = cell(item, blocks, header, marks[column])
      sources.set(made, item)
      return made
    })
    const converted: TableRowNode = { type: 'table_row', children }
    sources.set(converted, row)
    return converted
  })
  return { rows, width }
}

function gridTable(outer: Node | undefined, attrs: Attrs | undefined, title: readonly Inline[]): TableNode | undefined {
  const grid = rowsOf(outer, attrs)
  if (grid === undefined) return undefined
  const aligns = readColumnLists((name) => value(attrs, name) ?? null).aligns ?? []
  const columns = Array.from({ length: grid.width }, (_, index) => {
    const align = alignment(aligns[index])
    return { type: 'table_column' as const, ...(align === undefined ? {} : { align }) }
  })
  const caption = title.length === 0 ? undefined : { type: 'caption' as const,
    children: [{ type: 'paragraph' as const, children: [...title] }] }
  // C2-X-076: the rows `header-rows` counts are the head, so a row of joining span marks there is a header row.
  const headRows = count(attrs, 'header-rows')
  const head = grid.rows.slice(0, headRows)
  const body = grid.rows.slice(headRows)
  const sections: TableNode['children'] = []
  if (head.length > 0) sections.push({ type: 'table_head', children: head })
  if (body.length > 0) sections.push({ type: 'table_body', children: body })
  return { type: 'table', columns, children: sections,
    ...(caption === undefined ? {} : { caption }) }
}

/** The caption numbers or headings below `nodes` in source order, in the rows of the list tables or in their fallback. */
function resolvedNodes<T extends 'caption_number' | 'heading'>(
  type: T, nodes: readonly Node[], inRows: boolean, inIncludes: boolean,
): NodeOfType[T][] {
  const found: NodeOfType[T][] = []
  const visit = (node: Node): void => {
    if (isNodeOfType(node, type)) found.push(node)
    if (node.type === 'include' && !inIncludes) return
    if (node.type === 'block_extension') {
      const rows = inRows ? listTableRows(node) : undefined
      const read: readonly Node[] = rows !== undefined ? [rows] : node.fallback.length > 0 ? node.fallback : node.children
      read.forEach(visit)
      return
    }
    forEachSlot(node, (children) => { children.forEach(visit) }, SOURCE_ORDER)
  }
  nodes.forEach(visit)
  return found
}

/** Calls `take` with each node of `type` in the rows and its twin in the fallback, where the two views hold the same. */
function pairRows<T extends 'caption_number' | 'heading'>(
  type: T, rows: ListNode, node: BlockExtensionNode, take: (written: NodeOfType[T], resolved: NodeOfType[T]) => void,
): void {
  // The fallback can hold an include of the rows unexpanded; the nodes outside it pair up all the same.
  for (const inIncludes of [true, false]) {
    const written = resolvedNodes(type, [rows], true, inIncludes)
    const resolved = resolvedNodes(type, node.fallback, false, inIncludes)
    if (written.length !== resolved.length) continue
    written.forEach((one, at) => { const twin = resolved[at]; if (twin !== undefined) take(one, twin) })
    return
  }
}

/** Resolution reads the fallback; the rows, which the Markdown export writes, take its caption numbers and heading ids. */
export function fillRows(node: BlockExtensionNode): void {
  const rows = listTableRows(node)
  if (rows === undefined) return
  pairRows('caption_number', rows, node, (written, { n }) => { if (n !== undefined) written.n = n })
  pairRows('heading', rows, node, (written, { generatedId }) => { if (generatedId !== undefined) written.generatedId = generatedId })
}

function isListTableExtension(node: BlockExtensionNode): boolean {
  return node.name === 'carve.listTable' && node.version === '1'
}

/** The recognized list-table extension as the table shape the Markdown writer already handles. */
export function listTableAsTable(node: BlockExtensionNode): TableNode | undefined {
  if (!isListTableExtension(node)) return undefined
  return gridTable(node.slots?.['rows']?.[0], node.attrs, listTableCaption(node))
}

/** The label of a list-table extension, which its fallback does not hold. */
export function listTableLabel(node: BlockExtensionNode): string | undefined {
  const label = isListTableExtension(node) ? node.props?.['label'] : undefined
  return typeof label === 'string' ? label : undefined
}

/** The caption of a list-table extension, which its fallback does not hold. */
export function listTableCaption(node: BlockExtensionNode): readonly Inline[] {
  return isListTableExtension(node) ? (node.slots?.['caption'] ?? []) as Inline[] : []
}

/** The list that `listTableAsTable` or `listTableDivAsTable` makes a table of, without making it. */
export function listTableRows(node: BlockExtensionNode | DivNode): ListNode | undefined {
  let outer: Node | undefined
  if (node.type === 'block_extension') outer = isListTableExtension(node) ? node.slots?.['rows']?.[0] : undefined
  else outer = isListTableDiv(node) && node.children.length === 1 ? node.children[0] : undefined
  if (outer?.type !== 'list' || outer.children.length === 0) return undefined
  return outer.children.every(row => rowEntries(row) !== undefined) ? outer : undefined
}

export function isListTableDiv(node: DivNode): boolean {
  return node.attrs?.classes?.[0] === 'list-table'
}

/**
 * A div named `list-table` (C2-W-039) that the extension did not claim, read as 0.1.17 read it: a row may hold
 * several lists, which C2-X-078 leaves a core div.
 */
export function listTableDivAsTable(node: DivNode): TableNode | undefined {
  if (!isListTableDiv(node) || node.children.length !== 1) return undefined
  return gridTable(node.children[0], node.attrs, node.title ?? [])
}
