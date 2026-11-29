import {
  type Attrs, type Block, type BlockExtensionNode, type Inline, type ListItemNode, type TableCellNode, type TableNode,
  type TableRowNode,
} from '../ast.ts'

function value(attrs: Attrs | undefined, key: string): string | undefined {
  return attrs?.keyValues?.find(([name]) => name === key)?.[1]
}

function count(attrs: Attrs | undefined, key: string): number {
  const written = value(attrs, key)
  return written !== undefined && /^[0-9]+$/u.test(written) ? Math.min(Number(written), 10_000) : 0
}

function alignment(written: string | undefined): 'left' | 'right' | 'center' | undefined {
  const folded = written?.trim().toLowerCase()
  return folded === 'left' || folded === 'right' || folded === 'center' ? folded : undefined
}

function span(item: ListItemNode): 'rowspan' | 'colspan' | undefined {
  if (item.attrs !== undefined || item.children.length !== 1 || item.children[0]?.type !== 'paragraph') return undefined
  const inlines = item.children[0].children
  return inlines.length === 1 && inlines[0]?.type === 'text'
    ? inlines[0].value === '^' ? 'rowspan' : inlines[0].value === '<' ? 'colspan' : undefined : undefined
}

function cell(item: ListItemNode, header: boolean): TableCellNode {
  const mark = span(item)
  if (mark !== undefined) return { type: 'table_cell', header: false, span: mark, children: [] }
  return { type: 'table_cell', header, children: flatCell(item.children) }
}

function flatBlocks(children: readonly Block[]): Inline[] | undefined {
  const inlines: Inline[] = []
  for (const child of children) {
    const part = flatBlock(child)
    if (part === undefined) return undefined
    if (part.length === 0) continue
    if (inlines.length > 0) inlines.push({ type: 'text', value: ' ' })
    inlines.push(...part)
  }
  return inlines
}

function flatBlock(block: Block): Inline[] | undefined {
  if (block.type === 'paragraph' || block.type === 'heading') return block.children
  if (block.type === 'code_block') return [{ type: 'text', value: block.value.replace(/\r\n|\r|\n/gu, ' ') }]
  if (block.type === 'list') {
    const items = block.children.map(item => flatBlocks(item.children))
    if (items.some(item => item === undefined)) return undefined
    return items.flatMap((item, index) => index === 0 ? item! : [{ type: 'text', value: ' ' }, ...item!])
  }
  if (block.type === 'block_quote' || block.type === 'div' || block.type === 'section') return flatBlocks(block.children)
  return undefined
}

function flatCell(children: Block[]): TableCellNode['children'] {
  const inlines = flatBlocks(children)
  return inlines !== undefined && inlines.length > 0 ? [{ type: 'cell_paragraph', children: inlines }] : children
}

function rowsOf(node: BlockExtensionNode): { rows: TableRowNode[], width: number } | undefined {
  const outer = node.slots?.['rows']?.[0]
  if (outer?.type !== 'list' || outer.children.length === 0) return undefined
  const headRows = count(node.attrs, 'header-rows')
  const headCols = count(node.attrs, 'header-cols')
  const rows: TableRowNode[] = []
  let width = 0
  for (const [index, row] of outer.children.entries()) {
    if (row.children.length !== 1 || row.children[0]?.type !== 'list') return undefined
    const items = row.children[0].children
    if (items.length === 0) return undefined
    width = Math.max(width, items.length)
    const rowHead = index < headRows || value(items[0]?.attrs, 'header-row') !== undefined
    rows.push({ type: 'table_row', children: items.map((item, column) =>
      cell(item, rowHead || column < headCols || value(item.attrs, 'header') !== undefined)) })
  }
  return { rows, width }
}

/** The recognized list-table extension as the table shape the Markdown writer already handles. */
export function listTableAsTable(node: BlockExtensionNode): TableNode | undefined {
  if (node.name !== 'carve.listTable' || node.version !== '1') return undefined
  const grid = rowsOf(node)
  if (grid === undefined) return undefined
  const aligns = value(node.attrs, 'aligns')?.split(',') ?? []
  const columns = Array.from({ length: grid.width }, (_, index) => {
    const align = alignment(aligns[index])
    return { type: 'table_column' as const, ...(align === undefined ? {} : { align }) }
  })
  const title = (node.slots?.['caption'] ?? []) as Inline[]
  const caption = title.length === 0 ? undefined : { type: 'caption' as const,
    children: [{ type: 'paragraph' as const, children: title }] }
  return { type: 'table', columns, children: [{ type: 'table_body', children: grid.rows }],
    ...(caption === undefined ? {} : { caption }) }
}
