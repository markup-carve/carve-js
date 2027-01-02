// Table blocks of the block pass: the table opener, its rows and cells with their marks.
import { BRACE_OPEN, CARET, EQUALS, GREATER, LESS, QUESTION, SPACE, TAB, TILDE } from './chars.ts'
import { SHAPE_CONTINUATION_ROW } from './dispatch.ts'
import { ENTER, eventTag, EXIT } from './events.ts'
import { CELL, FLAG_CELL_ATTRIBUTES, FLAG_CONTINUATION, FLAG_HEADER, FLAG_SPAN_LEFT, FLAG_SPAN_UP, ROW, TABLE } from './kinds.ts'
import {
  attributeBlocksEnd, cellMarksLength, continuationClosingPipe, countValue, rowAttributeStart, rowClosingPipe,
  separatorPipes, skipSpaces, trimEnd,
} from './lines.ts'
import { trimSpaces } from './source.ts'
import { type BlockState, writeEvent } from './state.ts'
import { enterTag, pendingAttributeValues, shapesAt, SPAN_TAG } from './block-stack.ts'

const TABLE_COUNT_KEYS = ['footer-rows', 'header-rows', 'body-rows', 'body-header-rows', 'body-header-cols']

/** C2-B-166: a row opens a table. `footer-rows` (C2-B-187) and `header-rows` (C2-B-186) on its attribute line are read here. */
export function openTable(state: BlockState, end: number): boolean {
  const leaf = state.leaf
  const above = state.above
  const cursor = state.cursor
  const src = state.src
  const closing = rowClosingPipe(src, cursor.pos, end)
  if (closing < 0) return false
  let footerRows = 0
  let headLimit = -1
  let endsAtFoot = false
  if (above.takeAttributes) {
    const [footer, header, bodyRows, bodyHeaderRows, bodyHeaderCols] = pendingAttributeValues(state, TABLE_COUNT_KEYS)
    // C2-B-210: a value that is no count has no effect.
    footerRows = Math.max(0, countValue(footer!))
    headLimit = countValue(header!)
    // C2-B-187, C2-B-230: an empty `body-rows`, with no other body key that gives a body, ends the head above the foot.
    endsAtFoot = headLimit < 0 && footerRows > 0 && bodyRows !== null && trimSpaces(bodyRows!) === ''
      && (bodyHeaderRows === null || trimSpaces(bodyHeaderRows!) === '') && bodyHeaderCols === null
  }
  writeEvent(state, enterTag(state, TABLE, 0), cursor.pos, footerRows)
  leaf.kind = TABLE
  leaf.tableHeadRows = 0
  leaf.tableHeadOpen = headLimit !== 0
  leaf.tableHeadLimit = headLimit
  leaf.tableRows = 0
  leaf.tableFooterRows = footerRows
  leaf.tableHeadEndsAtFoot = endsAtFoot
  leaf.tableWidths = []
  writeRow(state, closing, end)
  return true
}

/** A row or a continuation row of the open table. Returns false for any other line (C2-B-170). */
export function tableLine(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const src = state.src
  const closing = rowClosingPipe(src, cursor.pos, end)
  if (closing >= 0) {
    writeRow(state, closing, end)
    return true
  }
  const last = (shapesAt(state) & SHAPE_CONTINUATION_ROW) === 0 ? -1 : continuationClosingPipe(src, cursor.pos, end)
  if (last < 0) return false
  // C2-B-184, C2-B-185: a fragment is plain text for the cell of its column in the row above.
  writeEvent(state, eventTag(ENTER, ROW, FLAG_CONTINUATION), cursor.pos, 0)
  let start = cursor.pos + 1
  const stops = separatorPipes(src, start, last + 1)
  if (state.leaf.tableHeadOpen) formHeadCells(state.leaf, stops.length)
  for (const stop of stops) {
    const content = skipSpaces(src, start, stop)
    writeEvent(state, eventTag(ENTER, CELL, 0), start, 0)
    writeEvent(state, SPAN_TAG, content, trimEnd(src, content, stop))
    writeEvent(state, eventTag(EXIT, CELL, 0), stop, 0)
    start = stop + 1
  }
  writeEvent(state, eventTag(EXIT, ROW, 0), end, 0)
  state.contentEnd = end
  return true
}

/** C2-B-176: fragments past the last column add cells to the head row above, which a `^` of the next row can join. */
function formHeadCells(leaf: BlockState['leaf'], columns: number): void {
  if (columns <= leaf.tableWidths.length) return
  // C2-B-178: a data cell ends the head above its row.
  if (leaf.tableHeadLimit < 0 && !leaf.tableFormedHeader) {
    leaf.tableHeadRows--
    leaf.tableHeadOpen = false
  }
  while (leaf.tableWidths.length < columns) leaf.tableWidths.push(1)
}

/** Writes the row at the cursor, whose closing pipe is at `closing`. The aux of a row is the offset of its attribute. */
function writeRow(state: BlockState, closing: number, end: number): void {
  const leaf = state.leaf
  const cursor = state.cursor
  const src = state.src
  const attribute = rowAttributeStart(src, closing, end)
  writeEvent(state, eventTag(ENTER, ROW, 0), cursor.pos, attribute < 0 ? 0 : attribute)
  const head: HeadTest = {
    headers: 0, others: 0, starts: [], widths: [], owner: -1, above: leaf.tableWidths, first: leaf.tableHeadRows === 0,
  }
  const cells: number[] = []
  let pipe = cursor.pos
  for (const next of separatorPipes(src, pipe + 1, closing + 1)) {
    const flags = writeCell(state, pipe, next)
    if (leaf.tableHeadOpen) cells.push(flags)
    pipe = next
  }
  for (let at = 0; at < cells.length;) at += testHeadCell(head, cells, at)
  writeEvent(state, eventTag(EXIT, ROW, 0), end, 0)
  state.contentEnd = end
  leaf.tableRows++
  // C2-B-178: the head is the leading rows made only of header cells; C2-B-186, C2-B-209: a valid `header-rows` count
  // makes it the first N rows whatever their cells, and a count past the last row is the number of rows.
  if (leaf.tableHeadLimit >= 0) {
    if (leaf.tableHeadOpen) leaf.tableHeadRows++
    leaf.tableHeadOpen = leaf.tableHeadRows < leaf.tableHeadLimit
  } else {
    leaf.tableHeadOpen = leaf.tableHeadOpen && head.headers > 0 && head.others === 0
    if (leaf.tableHeadOpen) leaf.tableHeadRows++
  }
  leaf.tableWidths = head.starts.map((start, column) => start === column ? head.widths[start]! : 0)
  leaf.tableFormedHeader = cells.every((flags) => (flags & (FLAG_HEADER | FLAG_SPAN_LEFT)) !== 0)
}

/** The head test of one row (C2-B-178): its cells counted, and for each column the start of the cell that covers it. */
interface HeadTest {
  headers: number
  others: number
  starts: number[]
  /** The width of each cell, by the column where it starts. */
  widths: number[]
  /** The column where the cell to the left starts, or -1 when no cell of this row is there to extend. */
  owner: number
  /** For each column of the row above, the width of the cell that starts there, or 0. */
  above: number[]
  first: boolean
}

/** C2-B-172: whether the `^` at `at` joins a cell of `width` columns above: the run of `<` behind it covers the other columns. */
function joinsAbove(cells: readonly number[], at: number, width: number): boolean {
  if (width <= 1) return width === 1
  let end = at + 1
  while (end < cells.length && ((cells[end] ?? 0) & FLAG_SPAN_LEFT) !== 0) end++
  return end - at === width
}

/**
 * C2-B-174: a mark that joins a cell, a `<` with a cell to its left or a `^` with its run of `<` below a cell, is
 * part of that cell, and only its header mark counts; a mark that joins nothing counts as the cell it is.
 * Returns the number of cells tested: a `^` is tested with its run.
 */
function testHeadCell(head: HeadTest, cells: readonly number[], at: number): number {
  const flags = cells[at] ?? 0
  const column = head.starts.length
  const header = (flags & FLAG_HEADER) !== 0
  if ((flags & FLAG_SPAN_LEFT) !== 0 && head.owner >= 0) {
    head.starts.push(head.owner)
    head.widths[head.owner]!++
    if (header) head.headers++
    return 1
  }
  const width = head.above[column] ?? 0
  if ((flags & FLAG_SPAN_UP) !== 0 && !head.first && joinsAbove(cells, at, width)) {
    // C2-B-172: a cell joined upward leaves no cell of this row to its left.
    head.owner = -1
    head.widths[column] = width
    for (const mark of cells.slice(at, at + width)) {
      head.starts.push(column)
      if ((mark & FLAG_HEADER) !== 0) head.headers++
    }
    return width
  }
  head.starts.push(column)
  head.widths[column] = 1
  if (header) head.headers++
  else head.others++
  head.owner = column
  return 1
}

/** Writes the cell between the pipes at `pipe` and `next` and returns its flags. */
function writeCell(state: BlockState, pipe: number, next: number): number {
  const src = state.src
  // C2-B-171: the header cell mark, a glued brace block, one space.
  let p = pipe + 1
  let flags = 0
  if (src.charCodeAt(p) === EQUALS && isHeaderMarkEnd(src, p + 1, next)) {
    flags = FLAG_HEADER
    p++
  }
  const blocksEnd = attributeBlocksEnd(src, p, next, true)
  // C2-B-182: the alignment marks come first in the brace block, the horizontal one in the low byte.
  const alignment = blocksEnd > p ? alignmentMarks(src, p) : 0
  if (blocksEnd > p) flags |= FLAG_CELL_ATTRIBUTES
  const content = skipSpaces(src, blocksEnd, next)
  const contentEnd = trimEnd(src, content, next)
  // C2-B-171, C2-B-172: the prefix is no content, so a cell behind one may hold only a span mark too.
  if (contentEnd - content === 1) flags |= spanMark(src.charCodeAt(content))
  writeEvent(state, eventTag(ENTER, CELL, flags), pipe, alignment)
  writeEvent(state, SPAN_TAG, content, contentEnd)
  writeEvent(state, eventTag(EXIT, CELL, 0), next, 0)
  return flags
}

/** C2-B-171: `=` is the header mark only before a space, a tab, `{`, an alignment mark or the end of the cell. */
function isHeaderMarkEnd(src: string, at: number, next: number): boolean {
  if (at >= next) return true
  const code = src.charCodeAt(at)
  return code === SPACE || code === TAB || code === BRACE_OPEN || code === LESS || code === GREATER || code === QUESTION ||
    code === TILDE
}

function alignmentMarks(src: string, pos: number): number {
  const marks = cellMarksLength(src, pos)
  if (marks === 0) return 0
  const horizontal = src.charCodeAt(pos + 1)
  return (horizontal === QUESTION ? 0 : horizontal) | (marks === 2 ? src.charCodeAt(pos + 2) << 8 : 0)
}

/** C2-B-172: a cell that holds only `<` or `^` is a span mark. */
function spanMark(code: number): number {
  if (code === LESS) return FLAG_SPAN_LEFT
  return code === CARET ? FLAG_SPAN_UP : 0
}
