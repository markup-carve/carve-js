// C2-W-088: shapes that no source reads back as. A group that holds one loses something in every form, so no other
// mode or path is tried for it after its first loss.
import type { Node } from './ast.ts'
import { opensRaw } from './write-raw-text.ts'
import { STANZA_FENCE } from './write-tables.ts'

/** The blocks that hold blocks, whose children are always written in their place. */
const BLOCKS: ReadonlySet<string> = new Set([
  'list', 'list_item', 'block_quote', 'div', 'definition_list', 'definition_description',
  'table', 'table_head', 'table_body', 'table_row', 'table_cell', 'line_block',
])

/** The holders of inline content whose first and last line the parser trims. */
const TRIMMED: ReadonlySet<string> = new Set(['paragraph', 'heading', 'line', 'cell_paragraph', 'definition_term'])

const INLINES: ReadonlySet<string> = new Set([
  'emphasis', 'strong', 'highlight', 'subscript', 'superscript', 'strike', 'insert', 'delete', 'span', 'link', 'inline_footnote',
])

const BLANK_LINE = /\n[ \t]*\r?\n/u

/** Whether `group` holds a shape that no parse gives, so that no write of it is free of losses. */
export function holdsUnreadable(group: readonly Node[]): boolean {
  const pending: [node: Node, inLine: boolean][] = group.map((node) => [node, false])
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, inLine] = next
    if (isBlankLeaf(node) || isRawText(node)) return true
    if (!('children' in node) || !(BLOCKS.has(node.type) || holdsInlines(node.type))) continue
    const line = inLine || node.type === 'line'
    if (holdsUnreadableChildren(node.type, node.children, line)) return true
    for (const child of node.children) pending.push([child, line])
  }
  return false
}

function holdsInlines(type: string): boolean {
  return TRIMMED.has(type) || INLINES.has(type)
}

/** C2-W-124: a raw block whose format opens no raw fence reads back as text. */
function isRawText(node: Node): boolean {
  return node.type === 'raw_block' && !opensRaw(node.format)
}

/** An inline value holds no blank line, which ends the paragraph around it. */
function isBlankLeaf(node: Node): boolean {
  return (node.type === 'code' || node.type === 'literal_inline' || node.type === 'math') && BLANK_LINE.test(node.value)
}

function holdsUnreadableChildren(type: string, children: readonly Node[], inLine: boolean): boolean {
  // A description needs a term above it.
  if (!holdsInlines(type)) return type === 'definition_list' && children[0]?.type === 'definition_description'
  const end = type === 'line' ? lastInLine(children) : children.length
  return (TRIMMED.has(type) && trimsEdge(type, children)) ||
    children.some((child, at) => neverFollows(type, child, children[at + 1])) ||
    (inLine && children.some((child, at) => breaksLine(child, at >= end)))
}

/** The place of the last node that a line keeps. */
function lastInLine(children: readonly Node[]): number {
  let end = children.length - 1
  for (let last = children[end]; last !== undefined && isBlankText(last); last = children[end]) end--
  return end
}

/** A text that a trimmed line end can leave out, so what stands beside it can meet. */
function isBlankText(node: Node): boolean {
  return node.type === 'text' && /^[ \t\r]*$/.test(node.value)
}

/** The parser drops a line end at either edge and the blanks in front, and a comment line that starts a paragraph is a block. */
function trimsEdge(type: string, children: readonly Node[]): boolean {
  const first = children[0]
  if (first === undefined) return false
  if (first.type === 'soft_break' || children[children.length - 1]!.type === 'soft_break') return true
  // A line keeps its blanks, and so does a cell of a delimited table.
  if (first.type === 'text') return type !== 'line' && type !== 'cell_paragraph' && !isBlankText(first) && /^[ \t]/.test(first.value)
  return type === 'paragraph' && first.type === 'comment' && first.form === 'line'
}

/**
 * Two soft breaks make a blank line, two bare code spans join, and a line comment runs to the end of its line. The next
 * line of a table cell can follow its comment at once.
 */
function neverFollows(type: string, node: Node, next: Node | undefined): boolean {
  if (next === undefined) return false
  if (node.type === 'comment' && node.form === 'line') {
    return TRIMMED.has(type) && type !== 'cell_paragraph' && next.type !== 'soft_break' && next.type !== 'hard_break' &&
      !isBlankText(next)
  }
  if (node.type === 'code') return next.type === 'code' && node.attrs === undefined
  return node.type === 'soft_break' && next.type === 'soft_break'
}

/** A line of a line block holds no line end, and a hard break only at its end. */
function breaksLine(node: Node, last: boolean): boolean {
  if (node.type === 'code' || node.type === 'math') return node.value.includes('\n') && !STANZA_FENCE.test(node.value)
  return node.type === 'soft_break' || (node.type === 'hard_break' && !last)
}
