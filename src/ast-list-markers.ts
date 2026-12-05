// The list marker and task item of a block tree, with their authored marker attributes.
import { type ListItemNode, type ListNode, type Marker } from './ast.ts'
import { isTaskMark } from './ast-nested-types.ts'
import { type Attributes, emptyAttributes, readGluedBlocks, takeKey } from './ast-attributes.ts'
import { setAttributes, type TreeContext } from './ast-inline.ts'
import { DIGIT_0, DIGIT_9, STAR } from './chars.ts'
import {
  BULLET_LIST, FLAG_ALPHA, FLAG_AUTO, FLAG_MARKER_ATTRIBUTES, FLAG_PAREN, FLAG_ROMAN, FLAG_STAR, FLAG_TIGHT, FLAG_UPPER,
} from './kinds.ts'
import { orderedDelimiter } from './lines.ts'
import { lineFeedAt } from './source.ts'
import { type BlockNode } from './tree.ts'
import { blockChildren, itemChildren } from './ast-blocks.ts'

const MAX_START_DIGITS = 9

/**
 * C2-B-045: the start value that the `start` key of an attribute line gives a list of `style`, or
 * -1 when its value is none: an unsigned decimal integer, at least 1 on letters and roman numerals.
 */
function startValue(value: string, style: string): number {
  if (value === '' || value.length > MAX_START_DIGITS) return -1
  for (let at = 0; at < value.length; at++) if (value.charCodeAt(at) < DIGIT_0 || value.charCodeAt(at) > DIGIT_9) return -1
  const start = Number(value)
  return start === 0 && style !== '1' ? -1 : start
}

function orderedMarker(node: BlockNode, attributes: Attributes | null): Marker {
  const flags = node.flags
  let style: NonNullable<Marker['style']> = (flags & FLAG_ROMAN) !== 0 ? 'i' : (flags & FLAG_ALPHA) !== 0 ? 'a' : '1'
  if ((flags & FLAG_UPPER) !== 0) style = style === 'i' ? 'I' : style === 'a' ? 'A' : '1'
  const marker: Marker = { kind: 'ordered', style, delimiter: (flags & FLAG_PAREN) !== 0 ? ')' : '.' }
  let start = (flags & FLAG_AUTO) === 0 ? node.aux : 1
  // C2-B-045: the attribute decides over the number of the first marker, and is then no key of the list.
  const authored = attributes?.keyValues.find((pair) => pair[0] === 'start')
  const fromKey = authored === undefined ? -1 : startValue(authored[1], style.toLowerCase())
  if (fromKey >= 0) {
    start = fromKey
    takeKey(attributes, 'start')
  }
  // C2-A-058: a start of 1 is omitted, and the bare dot starts at 1.
  if (start !== 1) marker.start = start
  return marker
}

export function listNode(ctx: TreeContext, node: BlockNode, flow: number, attributes: Attributes | null): ListNode {
  const bullet: Marker = { kind: 'bullet', char: (node.flags & FLAG_STAR) !== 0 ? '*' : '-' }
  return {
    type: 'list', marker: node.kind === BULLET_LIST ? bullet : orderedMarker(node, attributes),
    spacing: (node.exitFlags & FLAG_TIGHT) !== 0 ? 'tight' : 'loose', children: itemChildren(ctx, node.children!, flow),
  }
}

/** C2-B-101: the brace blocks that abut the marker of an item. */
function markerAttributes(ctx: TreeContext, node: BlockNode): Attributes | null {
  if ((node.flags & FLAG_MARKER_ATTRIBUTES) === 0) return null
  const src = ctx.src
  const end = lineFeedAt(src, node.start)
  const code = src.charCodeAt(node.start)
  const after = code === STAR || src[node.start] === '-' ? node.start + 1 : orderedDelimiter(src, node.start, end) + 1
  const attributes = emptyAttributes()
  readGluedBlocks(src, after, end, attributes)
  return attributes
}

export function itemNode(ctx: TreeContext, node: BlockNode, flow: number): ListItemNode {
  const out: ListItemNode = { type: 'list_item', children: blockChildren(ctx, node.children!, flow) }
  if (node.aux !== 0) {
    // The block scanner writes only task states admitted by C2-B-046 into aux.
    const mark = String.fromCharCode(node.aux)
    if (!isTaskMark(mark)) throw new Error('Block scanner produced an unknown task state')
    out.task = { mark }
  }
  setAttributes(out, markerAttributes(ctx, node))
  return out
}
