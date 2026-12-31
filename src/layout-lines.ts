// Line geometry for the source-layout record (spec/0.2/source-layout.md): line bounds, the columns
// of the block chapter, blank-line counts and UTF-8 byte offsets.
import { BRACKET_OPEN, BYTE_ORDER_MARK, COLON, CR, GREATER, HYPHEN, SPACE, STAR } from './chars.ts'
import {
  bulletMarkerEnd, descriptionMarkEnd, footnoteMarkerEnd, orderedDelimiter, orderedMarkerEnd, skipSpaces, taskBoxEnd,
} from './lines.ts'
import { isAscii, isSecondHalf, unitBytes } from './positions.ts'
import { advanceColumn } from './source.ts'

/** The offset of the first character of the line that holds `pos`. */
export function lineStartOf(src: string, pos: number): number {
  return pos <= 0 ? 0 : src.lastIndexOf('\n', pos - 1) + 1
}

/** The offset behind the last character of the line that holds `pos`, before its line ending. */
export function lineEndOf(src: string, pos: number): number {
  const feed = src.indexOf('\n', pos)
  if (feed < 0) return src.length
  // C2-B-010: only a CR before an LF ends the line with it.
  return feed > pos && src.charCodeAt(feed - 1) === CR ? feed - 1 : feed
}

/** Where a line stands behind its quote marks: the offset, the column from the start of the line and the column that counts as 0. */
interface Prefix {
  pos: number
  column: number
  origin: number
  marks: number
}

function columnAfter(src: string, from: number, to: number, column: number): number {
  for (let pos = from; pos < to; pos++) {
    // Columns count code points, so the second half of a pair adds none; an unpaired half is one.
    if (!isSecondHalf(src, pos)) column = advanceColumn(column, src.charCodeAt(pos))
  }
  return column
}

function quoteMarkEnd(src: string, pos: number, end: number): number {
  return pos + 1 < end && src.charCodeAt(pos + 1) === SPACE ? pos + 2 : pos + 1
}

/** The offset behind the marker of an item, a description or a footnote, and behind the task box of an item, or -1. */
function markerContent(src: string, pos: number, end: number): number {
  const code = src.charCodeAt(pos)
  if (code === COLON) return descriptionMarkEnd(src, pos, end)
  if (code === BRACKET_OPEN) return footnoteMarkerEnd(src, pos, end)
  const delimiter = code === HYPHEN || code === STAR ? -1 : orderedDelimiter(src, pos, end)
  const content = delimiter < 0 ? bulletMarkerEnd(src, pos, end) : orderedMarkerEnd(src, pos, delimiter, end)
  if (content < 0) return -1
  const box = taskBoxEnd(src, skipSpaces(src, content, end), end)
  return box < 0 ? content : box
}

/**
 * C2-B-003: reads at most `quotes` quote marks from `start`, each with its one space. With `markers`, the line is a
 * marker line, where a quote mark can stand behind the markers of the containers around it.
 */
export function readPrefix(src: string, start: number, end: number, quotes: number, markers = false): Prefix {
  // C2-B-165: a byte-order mark takes no column.
  const from = start === 0 && src.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : start
  const prefix: Prefix = { pos: from, column: 0, origin: 0, marks: 0 }
  while (prefix.marks < quotes) {
    const pos = skipSpaces(src, prefix.pos, end)
    if (pos >= end) break
    const quote = src.charCodeAt(pos) === GREATER
    const behind = quote ? quoteMarkEnd(src, pos, end) : markers ? markerContent(src, pos, end) : -1
    if (behind < 0) break
    prefix.column = columnAfter(src, prefix.pos, behind, prefix.column)
    prefix.pos = behind
    if (!quote) continue
    prefix.origin = prefix.column
    prefix.marks++
  }
  return prefix
}

/** C2-B-003 to C2-B-005: the zero-based column of `offset` inside `quotes` open quotes. Tab stops count from the start of the line. */
export function columnOf(src: string, offset: number, quotes: number): number {
  const prefix = readPrefix(src, lineStartOf(src, offset), offset, quotes, true)
  return columnAfter(src, prefix.pos, offset, prefix.column) - prefix.origin
}

/** True when the line `[start, end)` carries exactly `quotes` quote marks and nothing else but spaces and tabs. */
function isBlankInside(src: string, start: number, end: number, quotes: number): boolean {
  const prefix = readPrefix(src, start, end, quotes)
  return prefix.marks === quotes && skipSpaces(src, prefix.pos, end) >= end
}

/** C2-L-026: the blank lines directly above the line of `start`, down to the first line of the container that starts at `floor`. */
export function blankLinesBefore(src: string, start: number, floor: number, quotes: number): number {
  const first = lineStartOf(src, floor)
  let line = lineStartOf(src, start)
  let count = 0
  while (line > first) {
    const previous = lineStartOf(src, line - 1)
    if (!isBlankInside(src, previous, lineEndOf(src, previous), quotes)) break
    count++
    line = previous
  }
  return count
}

/**
 * C2-L-026: the blank lines directly below the line of `end`. They stop at `limit`, the end of the
 * container, unless the container is `open`: a quote ends at its last content, and the blank
 * lines that carry its mark are still inside it.
 */
export function blankLinesAfter(src: string, end: number, limit: number, quotes: number, open: boolean): number {
  let count = 0
  let feed = src.indexOf('\n', end)
  while (feed >= 0 && feed + 1 < src.length) {
    const start = feed + 1
    if (!open && start >= limit) break
    if (!isBlankInside(src, start, lineEndOf(src, start), quotes)) break
    count++
    feed = src.indexOf('\n', start)
  }
  return count
}

/**
 * C2-L-053: the end of the last line behind `end` that carries exactly `quotes` quote marks and
 * nothing else, or `end`. Such lines belong inside the quote and do not count after it.
 */
export function markedBlankEnd(src: string, end: number, quotes: number): number {
  let last = end
  let feed = src.indexOf('\n', end)
  while (feed >= 0 && feed + 1 < src.length) {
    const start = feed + 1
    const lineEnd = lineEndOf(src, start)
    if (!isBlankInside(src, start, lineEnd, quotes)) break
    last = lineEnd
    feed = src.indexOf('\n', start)
  }
  return last
}

/** C2-L-012: the UTF-8 byte offset of every string offset of `src`. */
export function byteOffsets(src: string): (offset: number) => number {
  if (isAscii(src)) return (offset) => offset
  const table = new Int32Array(src.length + 1)
  let bytes = 0
  for (let at = 0; at < src.length; at++) {
    table[at] = bytes
    bytes += unitBytes(src, at)
  }
  table[src.length] = bytes
  return (offset) => table[offset]!
}
