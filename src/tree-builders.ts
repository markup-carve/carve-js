// C2-T-082: the tree builders. Each returns the typed node that decodeTree gives for its JSON value.
import type {
  Block, CellParagraphNode, CodeBlockNode, CodeNode, EmphasisNode, HeadingNode, Inline, LinkNode, ListItemNode, ListNode,
  ParagraphNode, StrongNode, TableCellNode, TableNode, TableRowNode, TextNode,
} from './ast-nodes.ts'
import type { Marker } from './ast-nested-types.ts'

/** Inline children: inline nodes and strings, or one string; a string stands for a text node. */
export type InlineChildren = string | readonly (Inline | string)[]
/** List item children: block nodes and strings, or one string; a string stands for a paragraph. */
export type BlockChildren = string | readonly (Block | string)[]
export type ListSpacing = ListNode['spacing']
export interface BulletListOptions { spacing?: ListSpacing }
export interface OrderedListOptions { start?: number, spacing?: ListSpacing }
export interface TableOptions { header?: boolean }

function inlines(children: InlineChildren): Inline[] {
  return (typeof children === 'string' ? [children] : children).map((child) => typeof child === 'string' ? text(child) : child)
}

function blocks(children: BlockChildren): Block[] {
  return (typeof children === 'string' ? [children] : children).map((child) => typeof child === 'string' ? paragraph(child) : child)
}

export function text(value: string): TextNode {
  return { type: 'text', value }
}

export function emphasis(children: InlineChildren): EmphasisNode {
  return { type: 'emphasis', children: inlines(children) }
}

export function strong(children: InlineChildren): StrongNode {
  return { type: 'strong', children: inlines(children) }
}

export function code(value: string): CodeNode {
  return { type: 'code', value }
}

export function link(href: string, children: InlineChildren): LinkNode {
  return { type: 'link', href, children: inlines(children) }
}

export function paragraph(children: InlineChildren): ParagraphNode {
  return { type: 'paragraph', children: inlines(children) }
}

export function heading(level: 1 | 2 | 3 | 4 | 5 | 6, children: InlineChildren): HeadingNode {
  return { type: 'heading', level, children: inlines(children) }
}

export function listItem(children: BlockChildren): ListItemNode {
  return { type: 'list_item', children: blocks(children) }
}

export function bulletList(items: readonly ListItemNode[], options: BulletListOptions = {}): ListNode {
  return { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: options.spacing ?? 'tight', children: [...items] }
}

export function orderedList(items: readonly ListItemNode[], options: OrderedListOptions = {}): ListNode {
  const marker: Marker = { kind: 'ordered', style: '1', delimiter: '.' }
  if (options.start !== undefined && options.start !== 1) marker.start = options.start
  return { type: 'list', marker, spacing: options.spacing ?? 'tight', children: [...items] }
}

function tableRow(cells: readonly InlineChildren[], header: boolean): TableRowNode {
  return {
    type: 'table_row',
    children: cells.map((cell): TableCellNode => {
      const content: CellParagraphNode = { type: 'cell_paragraph', children: inlines(cell) }
      return { type: 'table_cell', header, children: [content] }
    }),
  }
}

export function table(rows: readonly (readonly InlineChildren[])[], options: TableOptions = {}): TableNode {
  const headRows = options.header === true ? rows.slice(0, 1) : []
  const bodyRows = rows.slice(headRows.length)
  const width = rows.reduce((widest, cells) => Math.max(widest, cells.length), 0)
  const node: TableNode = { type: 'table', columns: Array.from({ length: width }, () => ({ type: 'table_column' as const })), children: [] }
  if (headRows.length > 0) node.children.push({ type: 'table_head', children: headRows.map((cells) => tableRow(cells, true)) })
  if (bodyRows.length > 0) node.children.push({ type: 'table_body', children: bodyRows.map((cells) => tableRow(cells, false)) })
  return node
}

export function codeBlock(value: string, language?: string): CodeBlockNode {
  const node: CodeBlockNode = { type: 'code_block', value: value === '' || value.endsWith('\n') ? value : `${value}\n` }
  if (language !== undefined) node.syntax = language
  return node
}
