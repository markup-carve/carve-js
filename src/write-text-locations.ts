// The byte locations of supplied text nodes in a writer round's source.
import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, inlineTitleOf, writtenCaption, type Node, type TextNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { IN_CELL } from './write-inline-flags.ts'
import { escapeOffsets } from './write-inline-text.ts'

export const REPORTABLE_MARKS = /[<*/_~={:|]/g

/** The title, the children and the caption of `node`, in the order of the source. */
export function writtenNodes(node: Node): readonly Node[] {
  const title = inlineTitleOf(node)
  const caption = writtenCaption(node)
  if (title === undefined && caption === undefined) return childNodes(node)
  return [...title ?? [], ...childNodes(node), ...caption === undefined ? [] : [caption]]
}

/** Where each text leaf of a group stands in its written source, with the byte offset of each UTF-16 unit. */
export interface TextStarts {
  bytes: Uint32Array
  starts: Map<TextNode, [number, readonly number[]]>
}

export function writtenTextStarts(check: Check, group: readonly Node[], source: string): Map<TextNode, [number, readonly number[]]> {
  return locateTexts(check, group, source).starts
}

export function locateTexts(check: Check, group: readonly Node[], source: string,
  cells?: ReadonlySet<TextNode>, parsed = check.w.parsed, writable?: ReadonlySet<number>): TextStarts {
  const starts = new Map<TextNode, [number, readonly number[]]>()
  const bytes = byteOffsets(source)
  const inert = inertRanges(parsed?.children ?? [])
  const pending = [...group].reverse().map(node => ({ node, inCell: false }))
  let cursor = 0
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const { node } = entry
    if (node.type !== 'text') {
      pushReversed(pending, writtenNodes(node).map(child => ({ node: child, inCell: entry.inCell || node.type === 'table_cell' })))
      continue
    }
    const escapes = escapeOffsets(check.w, node, entry.inCell || cells?.has(node) ? IN_CELL : 0)
    let written = ''
    let from = 0
    let last = -1
    for (const at of escapes) {
      if (at <= last || at >= node.value.length) break
      written += node.value.slice(from, at) + '\\'
      from = last = at
    }
    written += node.value.slice(from)
    let start = nextTextPlace(source, written, cursor, bytes, inert, writable)
    let length = written.length
    if (start < 0) { start = nextTextPlace(source, node.value, cursor, bytes, inert, writable); length = node.value.length }
    if (start < 0) continue
    starts.set(node, [start, escapes])
    cursor = start + length
  }
  return { bytes, starts }
}

/** Text in a code, literal, or math span cannot be the source of a text leaf. */
function inertRanges(nodes: readonly Node[]): [number, number][] {
  const ranges: [number, number][] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const inert = node.type === 'code' || node.type === 'literal_inline' || node.type === 'math' || node.type === 'comment'
    if (inert && node.pos !== undefined) {
      ranges.push([node.pos.startOffset, node.pos.endOffset])
    } else pushAll(pending, writtenNodes(node))
  }
  ranges.sort((a, b) => a[0] - b[0])
  return ranges
}

function inertAt(inert: readonly [number, number][], byte: number): boolean {
  let low = 0
  let high = inert.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (inert[middle]![0] <= byte) low = middle + 1
    else high = middle
  }
  return low > 0 && byte < inert[low - 1]![1]
}

function nextTextPlace(source: string, value: string, cursor: number, bytes: Uint32Array, inert: readonly [number, number][],
  writable?: ReadonlySet<number>): number {
  if (value === '') return cursor
  const first = source.indexOf(value, cursor)
  const mark = writable === undefined ? -1 : value.search(REPORTABLE_MARKS)
  let fallback = -1
  for (let start = first; start >= 0; start = source.indexOf(value, start + 1)) {
    const byte = bytes[start]!
    if (inertAt(inert, byte)) continue
    // A preceding destination or attribute may spell the same text as this leaf.
    if (mark < 0 || writable?.has(start + mark)) return start
    if (fallback < 0) fallback = start
  }
  // Every place is in a span the parse formed, which can be one it read out of this text itself.
  return fallback < 0 ? first : fallback
}

function byteOffsets(source: string): Uint32Array {
  const bytes = new Uint32Array(source.length + 1)
  for (let at = 0, byte = 0; at < source.length; at++) {
    bytes[at] = byte
    const code = source.codePointAt(at)!
    byte += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
    if (code > 0xffff) { at++; bytes[at] = byte - 4 }
    bytes[at + 1] = byte
  }
  return bytes
}
