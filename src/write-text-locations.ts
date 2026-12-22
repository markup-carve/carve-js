// The byte locations of supplied text nodes in a writer round's source.
import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, inlineTitleOf, writtenCaption, type Node, type Position, type TextNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { IN_CELL } from './write-inline-flags.ts'
import { escapeOffsets } from './write-inline-text.ts'
import { MARK } from './write-tables.ts'
import { quotedEscape } from './write-attributes.ts'

export class TextContexts {
  readonly cells = new Set<TextNode>()
  readonly titles = new Set<TextNode>()
  readonly adjacent = new Set<TextNode>()

  offsets(check: Check, node: TextNode, inCell: boolean): readonly number[] {
    if (this.titles.has(node)) return titleOffsets(check, node)
    return escapeOffsets(check.w, node, inCell || this.cells.has(node) ? IN_CELL : 0)
  }
}

function titleOffsets(check: Check, node: TextNode): number[] {
  const requests = check.w.escapes.get(node) ?? []
  const offsets: number[] = []
  let index = 0
  for (let at = 0; at < node.value.length; at++) {
    if (requests[index] === at) {
      offsets.push(at)
      index++
    }
    if (quotedEscape(node.value, at)) offsets.push(at)
  }
  return offsets
}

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
  contexts?: TextContexts, parsed = check.w.parsed): TextStarts {
  const starts = new Map<TextNode, [number, readonly number[]]>()
  const bytes = byteOffsets(source)
  const inert = inertRanges(parsed?.children ?? [], contexts !== undefined)
  const places = new TextPlaces(source, bytes, inert)
  const pending = [...group].reverse().map(node => ({ node, inCell: false }))
  let cursor = 0
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const { node } = entry
    if (node.type !== 'text') {
      pushReversed(pending, writtenNodes(node).map(child => ({ node: child, inCell: entry.inCell || node.type === 'table_cell' })))
      continue
    }
    const escapes = contexts?.offsets(check, node, entry.inCell) ?? escapeOffsets(check.w, node, entry.inCell ? IN_CELL : 0)
    const written = escapedValue(node.value, escapes)
    const contiguous = contexts?.adjacent.has(node) && source.startsWith(written, cursor)
    let start = contiguous ? cursor : places.next(written, cursor)
    let length = written.length
    if (start < 0) { start = places.next(node.value, cursor); length = node.value.length }
    if (start < 0) continue
    starts.set(node, [start, escapes])
    cursor = start + length
  }
  return { bytes, starts }
}

function escapedValue(value: string, escapes: readonly number[]): string {
  let written = ''
  let from = 0
  let last = -1
  for (const at of escapes) {
    if (at <= last || at >= value.length) break
    written += value.slice(from, at) + '\\'
    from = last = at
  }
  return written + value.slice(from)
}

// Destinations, attributes and group labels are not the next leaf, even when they spell the same text.
function metadataRange(node: Node): [number, number] | undefined {
  if (!node.pos) return
  if (node.type === 'text') return
  // A split text run may itself supply the opening mark of a newly formed atom.
  if (node.type === 'autolink' || node.type === 'footnote_ref') return [node.pos.startOffset + 1, node.pos.endOffset]
  const opener = openerRange(node, node.pos)
  if (opener) return opener
  if (node.type === 'image' || writtenNodes(node).length === 0) return [node.pos.startOffset, node.pos.endOffset]
  return metadataTail(node)
}

/** The opener of a fence behind its title: up to the caption of a code block, or the first block below a group label. */
function openerRange(node: Node, { startOffset, endOffset }: Position): [number, number] | undefined {
  const code = node.type === 'code_block'
  if (!code && !('groupLabel' in node && node.groupLabel !== undefined)) return
  const title = code ? node.title : inlineTitleOf(node)
  const next = code ? node.caption : childNodes(node)[0]
  return [title?.at(-1)?.pos?.endOffset ?? startOffset, next?.pos?.startOffset ?? endOffset]
}

/** The inline nodes besides the marks that a destination, a label or attributes can follow. */
const TAILED: ReadonlySet<string> = new Set(['link', 'span', 'inline_footnote', 'inline_extension'])

function metadataTail(node: Node): [number, number] | undefined {
  if (!node.pos) return
  if (!TAILED.has(node.type) && !Object.hasOwn(MARK, node.type)) return
  const end = childNodes(node).at(-1)?.pos?.endOffset ?? node.pos.startOffset + 1
  if (end < node.pos.endOffset) return [end, node.pos.endOffset]
}

function openingRange(node: Node): [number, number] | undefined {
  if (!node.pos) return
  const first = writtenNodes(node)[0]?.pos
  if (first && Object.hasOwn(MARK, node.type)) return [node.pos.startOffset, first.startOffset]
  if (first && node.attrs && first.startLine > node.pos.startLine) return [node.pos.startOffset, first.startOffset]
}

/** Text in a code, literal, or math span cannot be the source of a text leaf. */
function inertRanges(nodes: readonly Node[], settled: boolean): [number, number][] {
  const ranges: [number, number][] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const inert = node.type === 'code' || node.type === 'literal_inline' || node.type === 'math' || node.type === 'comment'
    if (inert && node.pos !== undefined) {
      ranges.push([node.pos.startOffset, node.pos.endOffset])
      continue
    }
    if (settled) {
      const prefix = openingRange(node)
      if (prefix) ranges.push(prefix)
      const tail = metadataRange(node)
      if (tail) ranges.push(tail)
    }
    pushAll(pending, writtenNodes(node))
  }
  ranges.sort((a, b) => a[0] - b[0])
  return ranges
}

function inertAt(inert: readonly [number, number][], byte: number, end: number): boolean {
  let low = 0
  let high = inert.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (inert[middle]![0] <= byte) low = middle + 1
    else high = middle
  }
  const range = inert[low - 1]
  // A leaf that supplied both delimiters of the token owns that occurrence.
  return range !== undefined && byte < range[1] && (byte !== range[0] || end < range[1])
}

class TextPlaces {
  private readonly visible = new Map<string, number>()
  private readonly source: string
  private readonly bytes: Uint32Array
  private readonly inert: readonly [number, number][]

  constructor(source: string, bytes: Uint32Array, inert: readonly [number, number][]) {
    this.source = source
    this.bytes = bytes
    this.inert = inert
  }

  next(value: string, cursor: number): number {
    const { visible, source, inert, bytes } = this
    if (value === '') return cursor
    // The cursor only advances. A repeated flattened leaf need not search the
    // same suffix of opaque spans again when there was no later visible match.
    const next = visible.get(value)
    if (next !== undefined && next >= cursor) return next
    const first = source.indexOf(value, cursor)
    if (next === -1) return first
    for (let start = first; start >= 0; start = source.indexOf(value, start + 1)) {
      if (!inertAt(inert, bytes[start]!, bytes[start + value.length]!)) {
        if (start > first) visible.set(value, start)
        return start
      }
    }
    visible.set(value, -1)
    // All matches belong to spans formed by the supplied text itself.
    return first
  }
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
