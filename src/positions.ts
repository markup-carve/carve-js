// Positions of the public tree (C2-A-140, C2-A-141). Both passes work on string offsets; the tree
// builder stores those, and this file turns them into lines, columns and UTF-8 byte offsets in
// one walk over the finished tree.
import { type Node, type NodeSlots, type Position, titleOf } from './ast.ts'
import { BYTE_ORDER_MARK, LF } from './chars.ts'
import { CarveOptionError } from './options.ts'

const ASCII_END = 0x80
const TWO_BYTES_END = 0x800
const HIGH_SURROGATE = 0xd800
const LOW_SURROGATE_END = 0xdfff
const HIGH_SURROGATE_END = 0xdbff
const LOW_SURROGATE = 0xdc00
const ENCODER = new TextEncoder()

/** Whether the code units at `at` and `at + 1` of `text` are the two halves of one character. */
function isPairAt(text: string, at: number): boolean {
  const code = text.charCodeAt(at)
  // Written so that NaN, the code of an offset outside the text, is no half either.
  if (!(code >= HIGH_SURROGATE && code <= HIGH_SURROGATE_END)) return false
  const next = text.charCodeAt(at + 1)
  return next >= LOW_SURROGATE && next <= LOW_SURROGATE_END
}

/** Whether the code unit at `at` of `text` is the second half of a surrogate pair, so no character starts there. */
export function isSecondHalf(text: string, at: number): boolean {
  const code = text.charCodeAt(at)
  return code >= LOW_SURROGATE && code <= LOW_SURROGATE_END && isPairAt(text, at - 1)
}

/**
 * Bytes in UTF-8 of the code unit at `at` of `text`. A surrogate pair is four bytes, counted as two per half;
 * an unpaired surrogate is encoded as U+FFFD, three bytes, as UTF-8 encoders do.
 */
export function unitBytes(text: string, at: number): number {
  const code = text.charCodeAt(at)
  if (code < ASCII_END) return 1
  if (code < TWO_BYTES_END) return 2
  if (code < HIGH_SURROGATE || code > LOW_SURROGATE_END) return 3
  return isPairAt(text, at) || isSecondHalf(text, at) ? 2 : 3
}

/** The number of UTF-8 bytes of `src` (C2-A-010). */
export function utf8Length(src: string): number {
  if (src.length >= 128) return ENCODER.encode(src).length
  let bytes = 0
  for (let at = 0; at < src.length; at++) bytes += src.charCodeAt(at) < ASCII_END ? 1 : unitBytes(src, at)
  return bytes
}

const ASCII_CHUNK = new Uint8Array(4096)

function encodesAsAscii(part: string): boolean {
  const { read, written } = ENCODER.encodeInto(part, ASCII_CHUNK)
  return read === part.length && written === part.length
}

/** Whether each character of `part`, no longer than `ASCII_CHUNK`, is one byte. A minimal host has only `encode`. */
const isAsciiPart = 'encodeInto' in ENCODER ? encodesAsAscii : (part: string): boolean => utf8Length(part) === part.length

/** Whether every string offset of `src` is its byte offset. A long source is read in parts, so that no copy of it is made. */
export function isAscii(src: string): boolean {
  if (src.length < 128) return utf8Length(src) === src.length
  for (let at = 0; at < src.length; at += ASCII_CHUNK.length) {
    if (!isAsciiPart(src.slice(at, at + ASCII_CHUNK.length))) return false
  }
  return true
}

/**
 * The string offset of the UTF-8 byte offset `byte` of `src`, for a caller that holds a position
 * of the tree and an editor that counts in string offsets. An offset inside a character gives
 * the offset of that character, never the second half of a surrogate pair.
 */
export function stringOffsetOfByte(src: string, byte: number): number {
  let bytes = 0
  for (let at = 0; at < src.length;) {
    const units = isPairAt(src, at) ? 2 : 1
    const next = bytes + (units === 2 ? 4 : unitBytes(src, at))
    if (next > byte) return at
    bytes = next
    at += units
  }
  return src.length
}

/** `stringOffsetOfByte` for many offsets into one source, each walking only from the one before. */
export class ByteCursor {
  private at = 0
  private bytes = 0
  readonly src: string
  private known: boolean | undefined

  constructor(src: string) {
    this.src = src
  }

  private get ascii(): boolean {
    return this.known ??= isAscii(this.src)
  }

  stringOffset(byte: number): number {
    const src = this.src
    if (this.ascii) return byte < src.length ? byte : src.length
    if (this.bytes > byte) this.goBack(byte)
    while (this.at < src.length) {
      const units = isPairAt(src, this.at) ? 2 : 1
      const next = this.bytes + (units === 2 ? 4 : unitBytes(src, this.at))
      if (next > byte) break
      this.bytes = next
      this.at += units
    }
    return this.at
  }

  private goBack(byte: number): void {
    const src = this.src
    while (this.bytes > byte) {
      this.at -= this.at >= 2 && isPairAt(src, this.at - 2) ? 2 : 1
      this.bytes -= isPairAt(src, this.at) ? 4 : unitBytes(src, this.at)
    }
  }

  /** The byte offset of the string offset `at`, which lies at or after `stringOffset(byte)` of the last call. */
  byteOffset(at: number): number {
    if (this.ascii) return at
    let bytes = this.bytes
    for (let unit = this.at; unit < at; unit++) bytes += unitBytes(this.src, unit)
    return bytes
  }
}

/** The start of every line as a string offset and as a byte offset, and whether the line is ASCII, or null where all are. */
interface LineTable {
  starts: number[]
  bytes: number[]
  ascii: boolean[] | null
}

function lineMeasure(src: string, start: number, end: number): [number, boolean] {
  if (end - start >= 128) {
    const line = src.slice(start, end)
    const ascii = !/[^\x00-\x7f]/.test(line)
    return [ascii ? line.length : utf8Length(line), ascii]
  }
  let at = start
  while (at < end && src.charCodeAt(at) < ASCII_END) at++
  if (at === end) return [end - start, true]
  let bytes = at - start
  for (; at < end; at++) bytes += unitBytes(src, at)
  return [bytes, false]
}

/** The line table of an ASCII source, where every string offset is the byte offset. */
function asciiLineTable(src: string): LineTable {
  const starts = [0]
  for (let feed = src.indexOf('\n'); feed >= 0; feed = src.indexOf('\n', feed + 1)) starts.push(feed + 1)
  return { starts, bytes: starts, ascii: null }
}

function lineTable(src: string): LineTable {
  const ascii: boolean[] = []
  const table: LineTable = { starts: [0], bytes: [0], ascii }
  let bytes = 0
  for (let start = 0; start <= src.length;) {
    const feed = src.indexOf('\n', start)
    const end = feed < 0 ? src.length : feed + 1
    const measure = lineMeasure(src, start, end)
    bytes += measure[0]
    ascii.push(measure[1])
    if (feed < 0) break
    table.starts.push(end)
    table.bytes.push(bytes)
    start = end
  }
  return table
}

/** A place in the source that only moves forward inside one line, so a tree is placed in one pass. */
interface Cursor {
  src: string
  table: LineTable
  line: number
  offset: number
  bytes: number
  column: number
  /** Where the walk left each line, once it has gone back to one: a joined cell takes its fragments from line to line. */
  left: Map<number, LinePlace> | null
  /** Whether the source starts a file, so a U+FEFF at its start is a byte-order mark. */
  startsFile: boolean
}

interface LinePlace {
  offset: number
  bytes: number
  column: number
}

function lineOf(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle]! <= offset) low = middle
    else high = middle - 1
  }
  return low
}

/** Moves the cursor to the line of `target`: to the place where it left that line, or else to its start. */
function enterLine(cursor: Cursor, target: number): void {
  const { starts, bytes, ascii } = cursor.table
  if (ascii !== null && target < cursor.offset) cursor.left ??= new Map()
  cursor.left?.set(cursor.line, { offset: cursor.offset, bytes: cursor.bytes, column: cursor.column })
  cursor.line = lineOf(starts, target)
  const left = cursor.left?.get(cursor.line)
  const known = left !== undefined && left.offset <= target
  cursor.offset = known ? left.offset : starts[cursor.line]!
  cursor.bytes = known ? left.bytes : bytes[cursor.line]!
  cursor.column = known ? left.column : 1
}

/** Moves the cursor to the string offset `target`. */
function seek(cursor: Cursor, target: number): void {
  const table = cursor.table
  const nextStart = cursor.line + 1 < table.starts.length ? table.starts[cursor.line + 1]! : Infinity
  if (target < cursor.offset || target >= nextStart) enterLine(cursor, target)
  if (table.ascii === null || table.ascii[cursor.line]!) {
    cursor.bytes += target - cursor.offset
    cursor.column += target - cursor.offset
    cursor.offset = target
    return
  }
  const src = cursor.src
  // C2-B-165: a byte-order mark takes no column; its bytes still count.
  if (cursor.startsFile && cursor.offset === 0 && target > 0 && src.charCodeAt(0) === BYTE_ORDER_MARK) {
    cursor.bytes += unitBytes(src, 0)
    cursor.offset = 1
  }
  while (cursor.offset < target) {
    cursor.bytes += unitBytes(src, cursor.offset)
    // C2-A-141: columns count code points, so the first half of a pair adds none; an unpaired half is one.
    if (!isPairAt(src, cursor.offset)) cursor.column++
    cursor.offset++
  }
}

function placeStart(cursor: Cursor, pos: Position): void {
  seek(cursor, pos.startOffset)
  pos.startLine = cursor.line + 1
  pos.startColumn = cursor.column
  pos.startOffset = cursor.bytes
}

function placeEnd(cursor: Cursor, pos: Position, end: number): void {
  seek(cursor, end)
  pos.endLine = cursor.line + 1
  pos.endColumn = cursor.column
  pos.endOffset = cursor.bytes
}

/** Places a node, then the slots that hold positioned nodes in source order, then its end. */
function placeNode(cursor: Cursor, node: Node): void {
  const slots: NodeSlots = node
  const pos = node.pos
  const end = pos === undefined ? 0 : pos.endOffset
  if (pos !== undefined) placeStart(cursor, pos)
  const title = titleOf(slots)
  if (title !== undefined) placeAll(cursor, title)
  if (slots.children !== undefined) placeAll(cursor, slots.children)
  if (slots.caption !== undefined) placeNode(cursor, slots.caption)
  if (pos !== undefined) placeEnd(cursor, pos, end)
}

// forEach, not for-of: under an interpreter a for-of allocates an iterator and one result per node.
function placeAll(cursor: Cursor, nodes: readonly Node[]): void {
  nodes.forEach((node) => placeNode(cursor, node))
}

/**
 * Replaces the string offsets the tree builder stored in every `pos` by the six integers of C2-A-140. `ascii` tells
 * whether `src` is ASCII, for a caller that knows it, and `startsFile` is false for lines selected from a file.
 */
export function finishPositions(root: Node, src: string, ascii = isAscii(src), startsFile = true): void {
  const table = ascii ? asciiLineTable(src) : lineTable(src)
  placeNode({ src, table, line: 0, offset: 0, bytes: 0, column: 1, left: null, startsFile }, root)
}

/** The second byte range a lead byte allows, and the length of its sequence (WHATWG UTF-8 decode). */
function leadRule(lead: number): [number, number, number] | null {
  if (lead >= 0xc2 && lead <= 0xdf) return [0x80, 0xbf, 2]
  if (lead === 0xe0) return [0xa0, 0xbf, 3]
  if (lead === 0xed) return [0x80, 0x9f, 3]
  if (lead >= 0xe1 && lead <= 0xef) return [0x80, 0xbf, 3]
  if (lead === 0xf0) return [0x90, 0xbf, 4]
  if (lead >= 0xf1 && lead <= 0xf3) return [0x80, 0xbf, 4]
  if (lead === 0xf4) return [0x80, 0x8f, 4]
  return null
}

/** The byte length of the code point at `at`, or of the ill-formed sequence one U+FFFD replaces there (C2-B-218). */
function unitLength(bytes: Uint8Array, at: number): number {
  const lead = bytes[at]!
  if (lead < ASCII_END) return 1
  const rule = leadRule(lead)
  if (rule === null) return 1
  let length = 1
  for (let low = rule[0], high = rule[1]; length < rule[2]; length++, low = 0x80, high = 0xbf) {
    const next = bytes[at + length]
    if (next === undefined || next < low || next > high) break
  }
  return length
}

/**
 * C2-T-041: the line and column of C2-T-019 for a range that starts at the UTF-8 byte offset `offset` of `source`.
 * An offset outside the source or inside one code point, or one replaced ill-formed sequence, is refused.
 */
export function positionOf(source: string | Uint8Array, offset: number): { line: number, column: number } {
  if (typeof source !== 'string' && !(source instanceof Uint8Array)) throw new CarveOptionError('source', 'not text or bytes')
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > bytes.length) {
    throw new CarveOptionError('offset', `${String(offset)} is no offset into ${bytes.length} bytes`)
  }
  let line = 1
  let column = 1
  let at = 0
  const leadingBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  while (at < offset) {
    if (bytes[at] === LF) {
      line++
      column = 1
    } else if (at !== 0 || !leadingBom) column++
    at += unitLength(bytes, at)
  }
  if (at !== offset) throw new CarveOptionError('offset', `${offset} is inside the bytes of one code point`)
  return { line, column }
}
