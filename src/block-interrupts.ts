// The interruption rules of the block pass: which line ends or continues an open leaf (C2-B-0xx), and where a caption
// may follow a block.
import { continuesList, LIST_BOUNDARY_BLANKS } from './block-list-style.ts'
import { COLON } from './chars.ts'
import {
  SHAPE_ABBREVIATION_DEFINITION, SHAPE_BULLET, SHAPE_CAPTION, SHAPE_CODE_FENCE_OPENER, SHAPE_COMMENT_BLOCK_OPENER, SHAPE_DESCRIPTION,
  SHAPE_DIV_BARE_RUN, SHAPE_DIV_OPENER, SHAPE_FOOTNOTE_DEFINITION, SHAPE_LINK_DEFINITION, SHAPE_ORDERED, SHAPE_TABLE_ROW, SHAPE_TERM,
  SHAPE_THEMATIC_BREAK,
} from './dispatch.ts'
import { DESCRIPTION, DESCRIPTION_LIST, DIV, FOOTNOTE, isIndentContainer, isList, ITEM, QUOTE } from './kinds.ts'
import {
  captionContentStart, descriptionMarkEnd, isDefinition, isDescriptionListMark, isDisplayMathOnly, isFenceLine, isListMarker,
  isThematicBreak, opensListInParagraph, rowClosingPipe, skipSpaces,
} from './lines.ts'
import { isImageOnly } from './image-line.ts'
import { blanksAbove, type BlockState, MAX_DEPTH } from './state.ts'
import { divLength, shapesAt } from './block-stack.ts'

// Unions of the shapes of spec/0.2/data/line-shapes.json that one rule treats alike.
export const FENCE_SHAPES = SHAPE_CODE_FENCE_OPENER | SHAPE_DIV_BARE_RUN | SHAPE_DIV_OPENER | SHAPE_COMMENT_BLOCK_OPENER
const MARK_SHAPES = SHAPE_DESCRIPTION | SHAPE_TERM
const DEFINITION_SHAPES = SHAPE_FOOTNOTE_DEFINITION | SHAPE_LINK_DEFINITION | SHAPE_ABBREVIATION_DEFINITION
export const MARKER_SHAPES = SHAPE_BULLET | SHAPE_ORDERED

/** C2-B-017, C2-B-018: the two cases in which a caption line ends an open paragraph. */
export function captionsAfterParagraph(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const leaf = state.leaf
  const src = state.src
  if ((shapesAt(state) & SHAPE_CAPTION) === 0 || captionContentStart(src, state.cursor.pos, end) < 0) return false
  if (matched < containers.depth) return containers.kind[matched] === QUOTE
  return leaf.lines === 1 &&
    (isImageOnly(src, leaf.start, leaf.end) || isDisplayMathOnly(src, leaf.start, leaf.end))
}

/** C2-B-146: a caption line directly below a block that takes one, or below a line of an open quote (C2-B-018). */
export function captionsAfterBlock(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  if ((shapesAt(state) & SHAPE_CAPTION) === 0 || captionContentStart(state.src, state.cursor.pos, end) < 0) return false
  if (matched < containers.depth) return containers.kind[matched] === QUOTE
  return state.above.captionDepth === containers.depth
}

/** C2-B-234: a label takes only lines of its own containers that are indented past its marker. */
export function continuesLabel(state: BlockState, matched: number): boolean {
  const cursor = state.cursor
  return matched === state.containers.depth && cursor.column - cursor.origin > state.leaf.column
}

/**
 * The interrupters of an open text leaf: (a) a fence line, (b) a list marker, (c) a sibling mark or
 * definition, (e) a table row, (f) a thematic break.
 */
export function interruptsLeaf(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const shapes = shapesAt(state)
  // C2-B-014.
  if ((shapes & FENCE_SHAPES) !== 0 &&
    (src.charCodeAt(pos) === COLON ? divLength(state, end) > 0 : isFenceLine(src, pos, end))) {
    return !isRefusedDivLine(state, matched, end)
  }
  // C2-B-200.
  if ((shapes & SHAPE_THEMATIC_BREAK) !== 0 && isThematicBreak(src, pos, end)) return true
  // C2-B-019.
  if ((shapes & SHAPE_TABLE_ROW) !== 0) return rowClosingPipe(src, pos, end) >= 0
  if ((shapes & MARK_SHAPES) !== 0) return isDescriptionListMark(src, pos, end) && isSiblingMark(state, matched, end)
  if ((shapes & DEFINITION_SHAPES) !== 0 && pos === lineStart && isSiblingDefinition(state, matched, end)) return true
  return (shapes & MARKER_SHAPES) !== 0 && isListMarker(src, pos, end) && markerInterrupts(state, matched, end)
}

/**
 * C2-B-190, C2-B-024: past the depth cap a div line that closes no open div opens nothing and is text, so it is a lazy
 * line of the open paragraph and no interrupter.
 */
function isRefusedDivLine(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const src = state.src
  const pos = state.cursor.pos
  if (containers.depth <= MAX_DEPTH || src.charCodeAt(pos) !== COLON) return false
  const length = divLength(state, end)
  if (skipSpaces(src, pos + length, end) !== end) return true
  // The containers from `matched` on close first, as in `openBareRun`.
  for (let index = matched - 1; containers.kind[index] === DIV; index--) if (containers.column[index]! <= length) return false
  return true
}

/** C2-B-016: a mark at the column of the open description list, below a term or below description text. */
function isSiblingMark(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const column = cursor.column - cursor.origin
  const depth = containers.depth
  if (matched === depth) {
    return containers.kind[depth - 1] === DESCRIPTION_LIST && column === containers.column[depth - 1] && markFits(state, end)
  }
  return containers.kind[matched] === DESCRIPTION && column === containers.column[matched]
}

/**
 * C2-B-190: a mark at the cursor, below the open description list, opens its block. A term is a
 * leaf and always fits; a description is one more container, and past the cap its mark is text.
 */
export function markFits(state: BlockState, end: number, depth = state.containers.depth): boolean {
  return depth <= MAX_DEPTH || descriptionMarkEnd(state.src, state.cursor.pos, end) < 0
}

/**
 * C2-B-071: a term owns no lines, so with nothing open inside the description list at `list`, only a mark at the
 * list's column keeps it. C2-B-052.
 */
export function keepsDescriptionList(state: BlockState, list: number, end: number): boolean {
  const cursor = state.cursor
  return cursor.column - cursor.origin === state.containers.column[list] && isDescriptionListMark(state.src, cursor.pos, end) &&
    markFits(state, end, list + 1) && blanksAbove(state) < LIST_BOUNDARY_BLANKS
}

/** C2-B-016: a definition line at column 0 while a definition is open. */
function isSiblingDefinition(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  return matched === 1 && containers.depth > 1 && containers.kind[1] === FOOTNOTE && isDefinition(state.src, state.cursor.pos, end)
}

/** C2-B-190, C2-B-228: before closing containers, only a matching sibling fits in the last slot. */
function markerFits(state: BlockState, matched: number, end: number): boolean {
  const { depth, kind } = state.containers
  if (depth !== MAX_DEPTH) return depth < MAX_DEPTH
  return kind[matched] === ITEM && continuesList(state, matched - 1, end)
}

/** Interrupter (b) for a list marker at the cursor, by the first container the line does not carry. */
function markerInterrupts(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const depth = containers.depth
  // C2-B-015: a marker that opens a new list, and continues none, interrupts only as a bullet or with the value 1.
  const opens = opensListInParagraph(state.src, cursor.pos, end)
  if (matched === depth) {
    // C2-B-015: past the marker of the item the leaf sits in, a nested list opens.
    return opens && nestedMarkerInterrupts(state)
  }
  const kind = containers.kind[matched]
  const column = cursor.column - cursor.origin
  if (!markerFits(state, matched, end)) return false
  if (kind === QUOTE) {
    // C2-B-021: without the mark of a quote that sits in an item, the marker closes the quote.
    return opens && isIndentContainer(containers.kind[matched - 1]!)
  }
  if (kind === ITEM) {
    // The line is not indented past this item. C2-B-015: at its column the marker is a sibling.
    // C2-B-055: between two open lists it joins the deeper one. C2-B-054: left of every open list it continues the outermost.
    return column <= containers.column[matched]! || isIndentContainer(containers.kind[matched - 2]!)
  }
  // C2-B-015, C2-B-228: a footnote or description body the line is not indented past closes with the lists in it,
  // so a marker below one of them opens a new list in the container that owns the line, whatever its value.
  if ((kind === FOOTNOTE || kind === DESCRIPTION) && holdsList(state, matched, true)) return true
  // C2-B-022: at the column of a description list a list marker is a lazy line.
  return opens && kind === DESCRIPTION && column < containers.column[matched]! && isIndentContainer(containers.kind[matched - 2]!)
}

/**
 * C2-B-015: past the marker of the item, description or footnote body the leaf sits in, a nested list opens.
 * C2-B-234, C2-B-070: a term is a label that owns no lines, so below one the marker is tested in the
 * description list's container, as below a heading there.
 */
function nestedMarkerInterrupts(state: BlockState): boolean {
  const containers = state.containers
  const depth = containers.depth
  if (isIndentContainer(containers.kind[depth - 1]!)) return depth + 2 <= MAX_DEPTH + 1
  if (containers.kind[depth - 1] !== DESCRIPTION_LIST) return false
  // Closing the description list frees its slot before the new list and item open.
  if (depth + 1 > MAX_DEPTH + 1) return false
  const column = state.cursor.column - state.cursor.origin
  const listColumn = containers.column[depth - 1]!
  // C2-B-022: at the column of the description list a list marker is a lazy line.
  if (column === listColumn) return false
  if (column > listColumn) return isIndentContainer(containers.kind[depth - 2]!)
  // matchContainers has already established that every enclosing item or
  // description owns this line, including when a quote changes the origin.
  for (let at = depth - 2; at > 0; at--) {
    if (isIndentContainer(containers.kind[at]!)) return true
  }
  return false
}

/** Whether a list is open inside the container at `index`; with `beforeQuote`, C2-B-020: one outside every quote in it. */
function holdsList(state: BlockState, index: number, beforeQuote = false): boolean {
  const containers = state.containers
  for (let at = index + 1; at < containers.depth; at++) {
    if (beforeQuote && containers.kind[at] === QUOTE) return false
    if (isList(containers.kind[at]!)) return true
  }
  return false
}
