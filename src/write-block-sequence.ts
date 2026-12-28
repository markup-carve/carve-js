// The block nodes as Carve source: the layout of C2-W-017 to C2-W-034 and the canonical forms of
// C2-W-035 to C2-W-060. A block writes its lines behind `prefix`, the prefix of its containers.
import {
  type BlockExtensionNode,
  childNodes, type CodeBlockNode,
  type Node,
  writtenCaption
} from './ast.ts'
import { isRegionMarkerLine } from './include-source.ts'
import { braceBlock } from './write-attributes.ts'
import type { OpenerDepartures } from './write-block-departure.ts'
import { followsContainerDirectly, openerDepartures } from './write-block-departure.ts'
import { isFenced } from './write-block-fenced.ts'
import { captionedCode, LIST_BOUNDARY_BLANKS, listAttributes, NONE, writeBlock } from './write-blocks.ts'
import { divName, usesHardBreakOpener } from './write-hard-break-div.ts'
import { listMarkers, sameListKind } from './write-lists.ts'
import { emit, lose, type RepairWriter, type Writer } from './write-state.ts'

type SequenceFacts = Pick<Writer, 'facts'>
type SequenceChecks = RepairWriter & Pick<Writer, 'facts' | 'forms' | 'readComments'>
type SequenceList = Pick<Writer, 'bareDotLead' | 'lead' | 'facts'>
type SequenceAttributes = SequenceList & Pick<Writer, 'extensions' | 'softBreakDivs'>
import { tableAttribute } from './write-table.ts'


export const LAZY_CONTAINERS: readonly string[] = [
  'list', 'list_item', 'block_quote', 'definition_list', 'definition_description', 'footnote',
]
/** The containers that an indent or a mark keeps open, so that a comment-only line below one stays in it (C2-B-138). */
export const OPEN_CONTAINERS: readonly string[] = ['list', 'list_item', 'definition_list', 'definition_description', 'footnote']
export const OPAQUE: readonly string[] = ['code_block', 'raw_block']

/**
 * Whether a comment-only line directly below `node` would be read into it: as a lazy line of the
 * text leaf it ends in (C2-B-024), or as a child of a table (C2-A-086).
 */
export function takesLineBelow(w: SequenceFacts, node: Node): boolean {
  const type = node.type
  // C2-B-137, C2-B-138: a comment-only line below a heading is a child of the heading, whatever its indent.
  if (type === 'paragraph' || type === 'heading' || type === 'definition_term' || type === 'table' || hasCaption(node)) {
    return true
  }
  if (!LAZY_CONTAINERS.includes(type) || isFenced(w, node)) return false
  // A line without the quote mark directly below a quote stays in it (C2-B-138); a blank line ends the quote.
  if (type === 'block_quote') return true
  const children = childNodes(node)
  const last = children[children.length - 1]
  return last !== undefined && takesLineBelow(w, last)
}

export function isOpenContainer(w: SequenceFacts, node: Node): boolean {
  return OPEN_CONTAINERS.includes(node.type) && !isFenced(w, node)
}

/** C2-B-137: a colon container whose last fence a comment line ends closes with that fence, so its closer is left out. */
export const OPEN_COLONS: readonly string[] = ['div', 'admonition', 'line_block']

/**
 * The fence that ends the open container `node`, or null, with the colon containers between them in `colons`. A colon
 * container counts only below an open container, whose unowned comment line ends its fence (C2-W-123).
 */
export function lastFence(w: SequenceFacts, node: Node, colons: Node[] = []): Node | null {
  let at = node
  while (isOpenContainer(w, at) || (at !== node && isOpenColon(w, at))) {
    if (!isOpenContainer(w, at)) colons.push(at)
    const children = childNodes(at)
    const last = children[children.length - 1]
    if (last === undefined) return null
    at = last
  }
  // A caption line stands below the closer, so the fence is not the last line.
  if (hasCaption(at)) return null
  return OPAQUE.includes(at.type) || (at.type === 'comment' && at.form === 'block') ? at : null
}

export function hasCaption(node: Node): boolean {
  const own = writtenCaption(node)
  return own !== undefined && own.children.length > 0
}

/** A code block with a caption, or the extension node that claimed one. */
export function isCaptionedFence(node: Node): node is CodeBlockNode | BlockExtensionNode {
  return (node.type === 'code_block' || node.type === 'block_extension') && hasCaption(node)
}

export function isOpenColon(w: SequenceFacts, node: Node): boolean {
  if (hasCaption(node)) return false
  return OPEN_COLONS.includes(node.type) || (node.type === 'block_quote' && isFenced(w, node))
}

export function isCommentLine(node: Node | undefined): boolean {
  return node !== undefined && node.type === 'comment' && node.form !== 'block'
}

/** The index of the first block behind `at` that is no comment line, or `nodes.length`. */
export function commentLinesEnd(nodes: readonly Node[], at: number): number {
  let next = at + 1
  while (isCommentLine(nodes[next])) next++
  return next
}

/** C2-W-059: the blank lines before the comment `node`, which follows `before`. */
export function blankLinesBeforeComment(w: SequenceChecks, before: Node, node: Node): number {
  if (isReadIntoContainer(w, before, node)) loseReadComment(w, node)
  return commentBlankLines(w, before, node)
}

/** C2-B-138: whether the comment `node` below `before` is read into the container above, so it is lost. */
export function isReadIntoContainer(w: SequenceFacts & Pick<Writer, 'readComments' | 'lost'>, before: Node, node: Node): boolean {
  if (isCaptionedFence(before) && node.type === 'comment' && node.form === 'line') return false
  if (isRegionMarker(node) && isOpenContainer(w, before)) return false
  if (isCommentLine(node) && isOpenContainer(w, before)) return lastFence(w, before) === null
  return followsReadComment(w, before, node)
}

/** C2-W-059: the blank lines before the comment `node`, which follows `before`, without reporting anything. */
export function commentBlankLines(w: SequenceFacts & Pick<Writer, 'forms'>, before: Node, node: Node): number {
  // C2-W-059: a line comment after a code block with a caption stands between its closer and the caption line.
  if (isCaptionedFence(before) && node.type === 'comment' && node.form === 'line') return 0
  // C2-W-034, C2-W-123: a region marker is read into no container, so it ends the one above with the usual blank line,
  // also where the container ends with a fence that keeps its closer.
  if (isRegionMarker(node) && isOpenContainer(w, before)) return 1
  // C2-B-138: the line stays in the container, unless it ends a fence that the container ends with.
  if (isCommentLine(node) && isOpenContainer(w, before)) return lastFence(w, before) !== null ? 0 : 1
  return takesLineBelow(w, before) || (w.forms.get(node) ?? 0) > 0 ? 1 : 0
}

/**
 * C2-W-155, C2-B-137: per top-level block, the block above it. A line comment below an open container closes nothing,
 * so it is passed over, unless it is a region marker or ends the fence the container ends with (C2-W-123).
 */
export function topPredecessors(w: SequenceFacts, nodes: readonly Node[]): Map<Node, Node | undefined> {
  const above = new Map<Node, Node | undefined>()
  let last: Node | undefined
  for (const node of nodes) {
    above.set(node, last)
    const passed = isCommentLine(node) && !isRegionMarker(node) && last !== undefined && isOpenContainer(w, last) &&
      lastFence(w, last) === null
    if (!passed) last = node
  }
  return above
}

/** C2-B-137: a line comment directly below one that the container above read in is read into it as well. */
export function followsReadComment(w: Pick<Writer, 'readComments' | 'lost'>, before: Node, node: Node): boolean {
  return isCommentLine(node) && w.readComments.has(before) && w.lost.has(before) && !isRegionMarker(node)
}

export function loseReadComment(w: RepairWriter & Pick<Writer, 'readComments'>, node: Node): void {
  lose(w, node, null)
  w.readComments.add(node)
}

/** C2-W-034, C2-B-137: a region marker line ends the leaf and the unowned containers above it, so it keeps its line. */
export function isRegionMarker(node: Node): boolean {
  if (node.type !== 'comment' || node.form !== 'line') return false
  const line = `%% ${node.value}`
  return isRegionMarkerLine(line, 0, line.length)
}

function divAttributes(w: SequenceAttributes, node: Extract<Node, { type: 'div' }>): string {
  const classes = node.attrs?.classes ?? NONE
  if (usesHardBreakOpener(w, node)) return braceBlock(node, { skipClasses: [classes.length - 1] })
  const name = divName(w, node)
  const block = braceBlock(node, name === null ? {} : { skipClasses: [0] })
  return block === '' && name !== null ? braceBlock(node) : block
}

export function followingAttributes(w: SequenceAttributes, node: Node | undefined): string {
  // C2-W-117: no attribute line stands between the entries of a description list.
  if (node?.type === 'definition_term') return ''
  if (node?.type === 'list') return listAttributes(node, listMarkers(w, node).start)
  if (node?.type === 'div') return divAttributes(w, node)
  if (node?.type === 'table') return tableAttribute(w, node) || '{footer-rows=0}'
  return node === undefined ? '' : braceBlock(node)
}

/** The layout of a list of siblings: the blocks of a container, of a tight item, or the entries of a description list. */
export const BLOCKS = 0
export const TIGHT_ITEM = 1
export const ENTRIES = 2

/** C2-W-017, C2-W-018, C2-W-028, C2-W-059: the blank lines between `before` and the block `node` below it. */
export function blankLinesBetween(w: SequenceChecks & SequenceList & Pick<Writer, 'topBlocks'>,
  before: Node, list: Node | null, node: Node, nested: boolean): number {
  if (node.type === 'comment') return blankLinesBeforeComment(w, before, node)
  if (followsContainerDirectly(w, before, node)) return 0
  if (list !== null && sameListKind(w, list, node)) return LIST_BOUNDARY_BLANKS
  if (list?.type === 'list' && node.type === 'list' && list.marker.kind === 'ordered' &&
    node.marker.kind === 'ordered' && list.marker.style !== node.marker.style &&
    list.marker.delimiter === node.marker.delimiter) {
    // The next list's attribute line would be a lazy line of the open paragraph above it (C2-B-024).
    return listAttributes(node, listMarkers(w, node).start) !== '' && takesLineBelow(w, list) ? 1 : 0
  }
  return nested ? 0 : 1
}

/** C2-W-018: whether `node`, the second block of a tight item, is a nested list directly below the first paragraph. */
export function isNestedList(w: SequenceList, before: Node, node: Node, at: number): boolean {
  if (at !== 1 || node.type !== 'list' || before.type !== 'paragraph') return false
  // C2-B-015: only a bullet or a first marker with the value 1 opens a list below a paragraph.
  if (node.marker.kind === 'ordered' && (node.marker.start ?? 1) !== 1) return false
  // An attribute line directly below the paragraph would be a lazy line of it (C2-B-024).
  return listAttributes(node, listMarkers(w, node).start) === ''
}

/**
 * C2-B-138, C2-W-123: the fence an open container ends with takes its other spelling where a comment line follows the
 * container. A region marker closes the container by itself (C2-B-137), so before one the fence keeps its closer.
 */
export function markFenceBeforeComment(w: SequenceFacts & Pick<Writer, 'forms' | 'openColons'>,
  node: Node, next: Node | undefined): void {
  if (!isCommentLine(next) || isRegionMarker(next!) || !isOpenContainer(w, node)) return
  const colons: Node[] = []
  const fence = lastFence(w, node, colons)
  if (fence === null) return
  w.forms.set(fence, 1)
  for (const colon of colons) w.openColons.add(colon)
}

// `following` is the block behind the comment lines after `at`.
export function beforeSibling(w: Writer, nodes: readonly Node[], at: number, before: Node | null,
  list: Node | null, prefix: string, layout: number, following: Node | undefined): void {
  const node = nodes[at]!
  const attributes = isCommentLine(node) && before !== null && isOpenContainer(w, before)
    && w.prewrittenAttributes !== following ? followingAttributes(w, following) : ''
  if (before !== null) {
    const nested = layout === ENTRIES || (layout === TIGHT_ITEM && isNestedList(w, before, node, at))
    // C2-B-024, Example 264: an attribute line directly below an open paragraph is a lazy line of it, so one blank line
    // closes the container before the attribute lines of the next block that stand above a comment (C2-W-122).
    const blanks = attributes !== '' ? 1 : w.prewrittenAttributes === node ? 0 : blankLinesBetween(w, before, list, node, nested)
    for (let blank = blanks; blank > 0; blank--) emit(w, prefix, '')
  }
  if (attributes !== '' && following !== undefined) {
    emit(w, prefix, attributes)
    w.prewrittenAttributes = following
  }
}

/** C2-W-155: a top-level block, one space in where a typed-opener paragraph below needs it. */
export function writeTopBlock(w: Writer, node: Node, prefix: string, flags: number, departures: OpenerDepartures): void {
  // C2-W-122: the attribute line may already stand above a line comment.
  if (departures.columnZero.has(node) && w.prewrittenAttributes !== node) {
    emit(w, prefix, followingAttributes(w, node))
    w.prewrittenAttributes = node
  }
  writeBlock(w, node, departures.indented.has(node) ? `${prefix} ` : prefix, flags)
}

/** The last top-level block above `node` that is no comment, or null. */
export function blockAbove(w: Pick<Writer, 'topBlocks'>, node: Node): Node | null {
  let above = w.topBlocks.get(node)
  while (above?.type === 'comment') above = w.topBlocks.get(above)
  return above ?? null
}

export function writeSiblings(w: Writer, nodes: readonly Node[], prefix: string, flags: number, layout: number): void {
  let before: Node | null = null
  const departures = w.topBlocks.has(nodes[0]!) ? openerDepartures(w, nodes) : null
  // The last block that is no comment: comments do not keep two lists apart (C2-B-053), also where a top-level group
  // starts at a comment (C2-W-122).
  let list: Node | null = departures === null ? null : blockAbove(w, nodes[0]!)
  // Kept across a run of comment lines, which is walked once rather than once per comment.
  let after = -1
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    const start = w.lines.length
    const next = nodes[at + 1]
    if (after <= at) after = commentLinesEnd(nodes, at)
    beforeSibling(w, nodes, at, before, list, prefix, layout, nodes[after])
    markFenceBeforeComment(w, node, next)
    const written = w.lines.length
    if (isCaptionedFence(node)) at = captionedCode(w, nodes, at, prefix, flags)
    else if (departures === null) writeBlock(w, node, prefix, flags)
    else writeTopBlock(w, node, prefix, flags, departures)
    if (w.lines.length === written) {
      // C2-W-029: a block that writes nothing leaves no blank line behind.
      w.lines.length = start
      continue
    }
    before = node
    if (node.type !== 'comment') list = node
  }
}

/**
 * Writes sibling blocks with the blank lines between them. In a tight list the nested list that
 * follows the first paragraph of its item takes no blank line (C2-W-018).
 */
export function writeBlocks(w: Writer, nodes: readonly Node[], prefix: string, flags: number, tight: boolean): void {
  writeSiblings(w, nodes, prefix, flags, tight ? TIGHT_ITEM : BLOCKS)
}
