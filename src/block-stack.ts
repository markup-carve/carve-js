// The event stack of the block pass: entering, pushing and closing blocks, the spans of leaf lines, and the column
// reads every phase of the pass shares.
import { FIRST_CHARACTER_SHAPES } from './dispatch.ts'
import { ENTER, EventCursor, eventTag, EXIT, SPAN } from './events.ts'
import {
  ATTRIBUTES, COMMENT, DIV, FLAG_ATTRIBUTES, FLAG_BLOCK_MATH, FLAG_IMAGE, FLAG_TIGHT, FLAG_UNCLOSED, isIndentContainer, isList,
  isOpaqueLeaf, PARAGRAPH, QUOTE, TABLE,
} from './kinds.ts'
import { attributeKeyValues, divRunLength, isDisplayMathOnly } from './lines.ts'
import { isImageOnly } from './image-line.ts'
import { advanceColumn, isSpaceOrTab } from './source.ts'
import { blanksAbove, type BlockState, NO_LEAF, NO_LINE, writeEvent } from './state.ts'

export const SPAN_TAG = eventTag(SPAN, 0, 0)
const ASCII = 128

/** Moves the cursor past a quote mark. Columns count from behind it (C2-B-003). */
export function passQuoteMark(state: BlockState, end: number): void {
  const cursor = state.cursor
  cursor.pos++
  cursor.column++
  cursor.origin = cursor.column
  cursor.prefixEnd = cursor.pos
  cursor.prefixColumn = cursor.column
  skipIndent(state, end)
}

/** Moves the cursor to the first character that is not a space or a tab (C2-B-004). */
export function skipIndent(state: BlockState, end: number): void {
  const src = state.src
  const cursor = state.cursor
  let pos = cursor.pos
  let column = cursor.column
  while (pos < end) {
    const code = src.charCodeAt(pos)
    if (!isSpaceOrTab(code)) break
    column = advanceColumn(column, code)
    pos++
  }
  cursor.pos = pos
  cursor.column = column
}

/** The shapes the line at the cursor can have (data/line-shapes.json). */
export function shapesAt(state: BlockState): number {
  const code = state.src.charCodeAt(state.cursor.pos)
  return code < ASCII ? FIRST_CHARACTER_SHAPES[code]! : 0
}

/** Keeps repeated probes of a colon line from walking its opener more than once. */
export function divLength(state: BlockState, end: number): number {
  const pos = state.cursor.pos
  if (state.divRunPos !== pos || state.divRunEnd !== end) {
    state.divRunPos = pos
    state.divRunEnd = end
    state.divRunLength = divRunLength(state.src, pos, end)
  }
  return state.divRunLength
}

/** The start of the line's content once at most `strip` columns past its prefixes are stripped. */
export function contentStart(state: BlockState, end: number, strip: number): number {
  const cursor = state.cursor
  const src = state.src
  let pos = cursor.prefixEnd
  let column = cursor.prefixColumn
  while (pos < end) {
    const code = src.charCodeAt(pos)
    if (!isSpaceOrTab(code)) break
    const after = advanceColumn(column, code)
    if (after - cursor.origin > strip) break
    column = after
    pos++
  }
  return pos
}

/**
 * C2-B-130: a line block is stripped by the content column of the innermost item, description or footnote
 * body inside the innermost quote, or by the one space behind that quote mark (C2-B-003), not by its opener's indent.
 */
export function lineBlockStrip(state: BlockState, depth: number): number {
  const containers = state.containers
  for (let index = depth - 1; index > 0; index--) {
    const kind = containers.kind[index]!
    if (kind === QUOTE) return 1
    if (isIndentContainer(kind)) return Math.max(containers.content[index]!, 0)
  }
  return 0
}

/** A leaf of one line whose span is the line from the cursor on. */
export function writeLeafLine(state: BlockState, tag: number, kind: number, end: number): void {
  const cursor = state.cursor
  writeEvent(state, tag, cursor.pos, 0)
  writeEvent(state, SPAN_TAG, cursor.pos, end)
  writeEvent(state, eventTag(EXIT, kind, 0), end, 0)
}

/** Start and end of each pending attribute line. A comment line between two of them stands in no span (C2-B-137). */
export function pendingAttributeSpans(state: BlockState): [start: number, end: number][] {
  const spans: [start: number, end: number][] = []
  const cursor = new EventCursor(state.events, state.eventLength, state.above.attributesEvent)
  for (; cursor.more(); cursor.next()) {
    if (cursor.type() !== ENTER || cursor.kind() !== ATTRIBUTES) continue
    cursor.next()
    spans.push([cursor.start(), cursor.end()])
  }
  return spans
}

/** The values of `keys` on the pending attribute lines (C2-B-180, C2-B-187), as `attributeKeyValues` gives them. */
export function pendingAttributeValues(state: BlockState, keys: readonly string[]): (string | null)[] {
  const { attributesStart, attributesEnd, attributesSplit } = state.above
  if (!attributesSplit) return attributeKeyValues(state.src, attributesStart, attributesEnd, keys)
  const lines = pendingAttributeSpans(state).map(([start, end]) => attributeKeyValues(state.src, start, end, keys))
  return keys.map((_, at) => lines.reduce<string | null>((value, line) => line[at] ?? value, null))
}

export function writeComment(state: BlockState, end: number): void {
  writeLeafLine(state, eventTag(ENTER, COMMENT, 0), COMMENT, end)
  state.above.attributesSplit = true
  state.contentEnd = end
}

export function openTextLeaf(state: BlockState, kind: number, contentStart: number, end: number): void {
  const leaf = state.leaf
  writeEvent(state, SPAN_TAG, contentStart, end)
  leaf.kind = kind
  leaf.start = contentStart
  leaf.end = end
  leaf.lines = 1
}

export function openOpaqueLeaf(state: BlockState, kind: number, fenceChar: number, length: number): void {
  const leaf = state.leaf
  const cursor = state.cursor
  leaf.kind = kind
  leaf.fenceChar = fenceChar
  leaf.fenceLength = length
  leaf.fenceColumn = cursor.column - cursor.origin
  leaf.stanzaOpen = false
  leaf.commentRun = 0
  leaf.commentColumn = 0
  state.above.heldBlankLine = NO_LINE
}

/** The tag of an enter event. The first block of a line takes the pending attribute lines (C2-B-091). */
export function enterTag(state: BlockState, kind: number, flags: number): number {
  const above = state.above
  if (above.takeAttributes) {
    above.takeAttributes = false
    flags |= FLAG_ATTRIBUTES
  }
  return eventTag(ENTER, kind, flags)
}

export function push(state: BlockState, kind: number, flags: number, pos: number, aux: number, column: number): void {
  const containers = state.containers
  const depth = containers.depth
  containers.kind[depth] = kind
  containers.column[depth] = column
  containers.content[depth] = isIndentContainer(kind) ? -1 : 0
  containers.style[depth] = 0
  containers.loose[depth] = 0
  containers.depth = depth + 1
  writeEvent(state, enterTag(state, kind, flags), pos, aux)
}

/** Closes the open leaf or table. The facts of a leaf are set here (C2-B-191); `facts` adds one its closing line decides. */
export function closeLeaf(state: BlockState, facts = 0): void {
  const leaf = state.leaf
  const kind = leaf.kind
  if (kind === NO_LEAF) return
  leaf.kind = NO_LEAF
  if (kind === TABLE) {
    // C2-B-187: an empty `body-rows` ends the head above a footer count up to the rows, so all the rows leave no head.
    const rows = leaf.tableRows
    const foot = leaf.tableFooterRows
    if (leaf.tableHeadEndsAtFoot && foot <= rows && leaf.tableHeadRows > rows - foot) leaf.tableHeadRows = rows - foot
    // C2-B-147: a table takes a caption.
    writeEvent(state, eventTag(EXIT, TABLE, 0), state.contentEnd, leaf.tableHeadRows)
    state.above.captionDepth = state.containers.depth
    return
  }
  writeEvent(state, eventTag(EXIT, kind, facts | leafFacts(state, kind)), state.contentEnd, 0)
}

function leafFacts(state: BlockState, kind: number): number {
  const leaf = state.leaf
  const above = state.above
  if (isOpaqueLeaf(kind)) {
    if (above.heldBlankLine !== NO_LINE) {
      // C2-B-113: the blank lines an unclosed leaf did not take stand between blocks.
      above.blankCount = blanksAbove(state)
      above.heldBlankLine = NO_LINE
    }
    // C2-B-111, C2-B-163.
    return FLAG_UNCLOSED
  }
  if (kind !== PARAGRAPH || leaf.lines !== 1) return 0
  // C2-B-157, C2-B-158: a paragraph that closes holding nothing but one image or one display math span (block image, block math).
  if (isImageOnly(state.src, leaf.start, leaf.end)) return FLAG_IMAGE
  return isDisplayMathOnly(state.src, leaf.start, leaf.end) ? FLAG_BLOCK_MATH : 0
}

/**
 * Closes the open leaf and the containers above stack index `depth`. Tightness is set here (C2-B-191), and a div
 * other than `closed`, the one its closer ends, is marked as ending without one (C2-B-111).
 */
export function closeTo(state: BlockState, depth: number, closed = -1): void {
  closeLeaf(state)
  const containers = state.containers
  while (containers.depth > depth) {
    const index = --containers.depth
    const kind = containers.kind[index]!
    let flags = isList(kind) && containers.loose[index] === 0 ? FLAG_TIGHT : 0
    if (kind === DIV && index !== closed) flags = FLAG_UNCLOSED
    writeEvent(state, eventTag(EXIT, kind, flags), state.contentEnd, 0)
  }
}
