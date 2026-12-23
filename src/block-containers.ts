// Container blocks of the block pass: matching the open containers on a line and opening quotes, list items,
// descriptions and footnotes.
import { BRACE_OPEN, LOWER_A, LOWER_X, SPACE, UPPER_A, UPPER_X } from './chars.ts'
import { SHAPE_BULLET, SHAPE_DESCRIPTION, SHAPE_FOOTNOTE_DEFINITION, SHAPE_ORDERED, SHAPE_QUOTE } from './dispatch.ts'
import {
  BULLET_LIST, DESCRIPTION, DESCRIPTION_LIST, FLAG_ALPHA, FLAG_AUTO, FLAG_MARKER_ATTRIBUTES, FLAG_ROMAN,
  FLAG_UPPER, FOOTNOTE, isIndentContainer, isList, ITEM, ORDERED_LIST, QUOTE,
} from './kinds.ts'
import {
  bulletMarkerEnd, decimalValue, descriptionMarkEnd, footnoteMarkerEnd, isListMarker, isQuoteMark,
  orderedDelimiter, orderedMarkerEnd, romanValue, taskBoxEnd,
} from './lines.ts'
import { advanceColumn } from './source.ts'
import { type BlockState, MAX_DEPTH } from './state.ts'
import { keepsDescriptionList, MARKER_SHAPES } from './block-interrupts.ts'
import { closeTo, passQuoteMark, push, shapesAt, skipIndent } from './block-stack.ts'
import { bulletStyle, LIST_BOUNDARY_BLANKS, orderedStyle } from './block-list-style.ts'

const CONTAINER_SHAPES = SHAPE_QUOTE | MARKER_SHAPES | SHAPE_DESCRIPTION | SHAPE_FOOTNOTE_DEFINITION

/**
 * Reads the prefixes of the line outside-in (C2-B-008) and returns how many stack entries
 * the line carries. A quote needs its mark. An item, a description and a footnote body need
 * the line indented past their marker column (C2-B-025); a line that is blank so far passes
 * them (C2-B-009). Lists and divs have no prefix, so the result can be the index of an item
 * whose list is still undecided.
 */
export function matchContainers(state: BlockState, lineStart: number, end: number): number {
  const src = state.src
  const containers = state.containers
  const depth = containers.depth
  const cursor = state.cursor
  cursor.pos = lineStart
  cursor.column = 0
  cursor.origin = 0
  cursor.prefixEnd = lineStart
  cursor.prefixColumn = 0
  skipIndent(state, end)
  let index = 1
  // The loop of `matchFrom`, kept inline on this path, which every line takes.
  for (; index < depth; index++) {
    const kind = containers.kind[index]!
    if (kind === QUOTE) {
      if (!isQuoteMark(src, cursor.pos, end)) break
      passQuoteMark(state, end)
    } else if (isIndentContainer(kind)) {
      if (cursor.pos < end && cursor.column - cursor.origin <= containers.column[index]!) break
    }
  }
  return index
}

/** C2-B-251: a region line carries the containers through its host in a virtual prefix; the rest are matched as usual. */
export function matchBehindPrefix(state: BlockState, lineStart: number, end: number): number {
  const plus = state.plus
  const cursor = state.cursor
  cursor.pos = lineStart
  cursor.column = plus.column
  cursor.origin = plus.origin
  cursor.prefixEnd = lineStart
  cursor.prefixColumn = plus.column
  skipIndent(state, end)
  return matchFrom(state, plus.host + 1, end)
}

/** The line as the pass reads it: behind the host prefix inside an attachment region. */
export function matchLine(state: BlockState, lineStart: number, end: number): number {
  return state.plus.virtual ? matchBehindPrefix(state, lineStart, end) : matchContainers(state, lineStart, end)
}

function matchFrom(state: BlockState, from: number, end: number): number {
  const src = state.src
  const containers = state.containers
  const depth = containers.depth
  const cursor = state.cursor
  let index = from
  for (; index < depth; index++) {
    const kind = containers.kind[index] ?? 0
    if (kind === QUOTE) {
      if (!isQuoteMark(src, cursor.pos, end)) break
      passQuoteMark(state, end)
    } else if (isIndentContainer(kind)) {
      if (cursor.pos < end && cursor.column - cursor.origin <= (containers.column[index] ?? 0)) break
    }
  }
  return index
}

/** C2-B-026: closes the containers that do not own the line. */
export function closeUnowned(state: BlockState, matched: number, end: number): void {
  const containers = state.containers
  const cursor = state.cursor
  const src = state.src
  if (matched < containers.depth) {
    // Below a marker the list of an item stays open: `openItem` decides between a sibling
    // and a new list (C2-B-049, C2-B-053, C2-B-054). Any other line closes that list too.
    // A description list is judged below.
    const keepsList = containers.kind[matched] !== ITEM || isListMarker(src, cursor.pos, end)
    closeTo(state, keepsList ? matched : matched - 1)
  }
  const top = containers.depth - 1
  if (containers.kind[top] === DESCRIPTION_LIST && !keepsDescriptionList(state, top, end)) closeTo(state, top)
}

/** Tries the container shapes the first character allows, in the order of their bits. */
export function openContainer(state: BlockState, lineStart: number, end: number): boolean {
  let shapes = shapesAt(state) & CONTAINER_SHAPES
  while (shapes !== 0) {
    const shape = shapes & -shapes
    if (openContainerOf(state, shape, lineStart, end)) return true
    shapes ^= shape
  }
  return false
}

function openContainerOf(state: BlockState, shape: number, lineStart: number, end: number): boolean {
  switch (shape) {
    case SHAPE_QUOTE: return openQuote(state, end)
    case SHAPE_BULLET: return openBulletItem(state, end)
    case SHAPE_ORDERED: return openOrderedItem(state, end)
    case SHAPE_DESCRIPTION: return openDescription(state, end)
    case SHAPE_FOOTNOTE_DEFINITION: return openFootnote(state, lineStart, end)
    default: return false
  }
}

function openQuote(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  if (!isQuoteMark(state.src, cursor.pos, end) || state.containers.depth > MAX_DEPTH) return false
  push(state, QUOTE, 0, cursor.pos, 0, 0)
  passQuoteMark(state, end)
  return true
}

/** C2-B-074: a description line with no term above it is text. */
function openDescription(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const markEnd = descriptionMarkEnd(state.src, cursor.pos, end)
  const containers = state.containers
  if (markEnd < 0 || containers.kind[containers.depth - 1] !== DESCRIPTION_LIST || containers.depth > MAX_DEPTH) return false
  push(state, DESCRIPTION, 0, cursor.pos, 0, cursor.column - cursor.origin)
  moveTo(state, markEnd, end)
  return true
}

/** C2-B-081, C2-B-082: a footnote definition stands at column 0 outside every container. */
function openFootnote(state: BlockState, lineStart: number, end: number): boolean {
  const cursor = state.cursor
  if (cursor.pos !== lineStart || state.containers.depth !== 1) return false
  const markerEnd = footnoteMarkerEnd(state.src, cursor.pos, end)
  if (markerEnd < 0) return false
  push(state, FOOTNOTE, 0, cursor.pos, 0, 0)
  moveTo(state, markerEnd, end)
  return true
}

/** C2-B-046: the state of the task box at `pos` that ends at `boxEnd`, 0 where there is none; `X` is read as `x`. */
function taskState(src: string, pos: number, boxEnd: number): number {
  if (boxEnd < 0) return 0
  const state = src.charCodeAt(pos + 1)
  return state === UPPER_X ? LOWER_X : state
}

/**
 * C2-B-245, C2-B-252: the task box at the cursor, on the line merged behind a marker-line plus, is the box of the item
 * where the `+` stood directly behind the one space of the marker and the marker line has no box of its own.
 */
export function takeMergedTaskBox(state: BlockState, end: number): void {
  const { src, cursor, containers } = state
  const boxEnd = taskBoxEnd(src, cursor.pos, end)
  if (boxEnd < 0) return
  const plusAt = state.plus.records.at(-1)?.plus ?? 0
  // Nothing is written between the marker line and this one, so the last event opened the item.
  const itemAux = state.eventLength - 1
  if (src.charCodeAt(plusAt - 2) === SPACE || state.events[itemAux] !== 0) return
  state.events[itemAux] = taskState(src, cursor.pos, boxEnd)
  moveTo(state, boxEnd, end)
  containers.content[containers.depth - 1] = state.plus.column - state.plus.origin
}

function openBulletItem(state: BlockState, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const markerEnd = bulletMarkerEnd(src, pos, end)
  if (markerEnd < 0) return false
  const boxEnd = taskBoxEnd(src, markerEnd, end)
  // C2-B-049: a task box is a fact of the item, not of the list, so boxed and plain items are siblings.
  const style = bulletStyle(src, pos)
  const box = taskState(src, markerEnd, boxEnd)
  if (!openItem(state, BULLET_LIST, style, 0, 0, box, pos + 1)) return false
  moveToContent(state, markerEnd, boxEnd, end)
  return true
}

/** The number of an ordered marker of letters of the style `style`. */
function letterStart(src: string, pos: number, delimiter: number, style: number): number {
  if ((style & FLAG_ROMAN) !== 0) return romanValue(src, pos, delimiter)
  return src.charCodeAt(pos) - ((style & FLAG_UPPER) !== 0 ? UPPER_A : LOWER_A) + 1
}

function openOrderedItem(state: BlockState, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const delimiter = orderedDelimiter(src, pos, end)
  if (delimiter < 0) return false
  const markerEnd = orderedMarkerEnd(src, pos, delimiter, end)
  if (markerEnd < 0) return false
  const boxEnd = taskBoxEnd(src, markerEnd, end)
  const box = taskState(src, markerEnd, boxEnd)
  const style = orderedStyle(state, state.containers.depth - 1, delimiter)
  let start = -1
  if (delimiter !== pos) {
    start = (style & (FLAG_ALPHA | FLAG_ROMAN)) === 0 ? decimalValue(src, pos, delimiter) : letterStart(src, pos, delimiter, style)
  }
  const auto = start < 0
  if (!openItem(state, ORDERED_LIST, style, auto ? FLAG_AUTO : 0, auto ? 0 : start, box, delimiter + 1)) return false
  moveToContent(state, markerEnd, boxEnd, end)
  return true
}

/** C2-B-027, C2-L-051: a task box does not move the content column, which stays at the task mark. */
function moveToContent(state: BlockState, markerEnd: number, boxEnd: number, end: number): void {
  advanceTo(state, markerEnd)
  if (boxEnd >= 0) {
    const containers = state.containers
    containers.content[containers.depth - 1] = state.cursor.column - state.cursor.origin
    advanceTo(state, boxEnd)
  }
  skipIndent(state, end)
}

/** Moves the cursor from a marker to `pos` and on to the content column. A marker holds no tab. */
function moveTo(state: BlockState, pos: number, end: number): void {
  advanceTo(state, pos)
  skipIndent(state, end)
}

function advanceTo(state: BlockState, pos: number): void {
  const cursor = state.cursor
  for (let at = cursor.pos; at < pos;) {
    const code = state.src.codePointAt(at)!
    cursor.column = advanceColumn(cursor.column, code)
    at += code > 0xffff ? 2 : 1
  }
  cursor.pos = pos
}

/**
 * Opens an item at the cursor, and a list around it unless the open list on top of the stack
 * takes it as a sibling. `afterMarker` is the offset behind the marker, where brace blocks
 * may abut it (C2-B-101). Returns false at the depth cap (C2-B-190).
 */
function openItem(
  state: BlockState, listKind: number, style: number, listFlags: number, listAux: number, itemAux: number,
  afterMarker: number,
): boolean {
  const containers = state.containers
  const above = state.above
  const cursor = state.cursor
  let top = containers.depth - 1
  if (isList(containers.kind[top]!)) {
    if (
      containers.kind[top] !== listKind || containers.style[top] !== style ||
      above.blankCount >= LIST_BOUNDARY_BLANKS
    ) {
      // C2-B-050, C2-B-052: another kind, or three blank lines, end the list.
      closeTo(state, top)
      top--
    } else if (above.blankCount > 0) {
      // C2-B-065: a blank line counts for the list whose sibling follows it.
      containers.loose[top] = 1
    }
  }
  const column = cursor.column - cursor.origin
  if (!isList(containers.kind[top]!)) {
    if (containers.depth + 2 > MAX_DEPTH + 1) return false
    push(state, listKind, style | listFlags, cursor.pos, listAux, column)
    containers.style[containers.depth - 1] = style
  }
  const itemFlags = state.src.charCodeAt(afterMarker) === BRACE_OPEN ? FLAG_MARKER_ATTRIBUTES : 0
  push(state, ITEM, itemFlags, cursor.pos, itemAux, column)
  return true
}
