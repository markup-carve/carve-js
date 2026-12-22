// The inline nodes as Carve source (C2-W-069 to C2-W-080, C2-W-116). A line break of the
// content is a line feed in the string; the block that holds the content places the lines.
import { CELL_PIPE, ESCAPE_MARK } from './write-tables.ts'
import type {
  TextNode
} from './ast.ts'
import { unitBytes } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { BACKSLASH, IN_CELL, PIPE, SPACE } from './write-inline-flags.ts'
import { type BraceQuoteCursor, inQuotedBrace, quotedPipeAlreadyEscaped } from './write-quoted-brace.ts'
import type { Writer } from './write-state.ts'

type TextEscapes = Pick<Writer, 'escapes'>
type TextTrace = TextEscapes & Pick<Writer, 'escapeTrace'>
type TextWriter = TextTrace & Pick<Writer, 'wrapPoints'>

/** C2-W-097: a backslash that the next character of the same text would make an escape is written twice. */
export function doubles(value: string, at: number, cursor: BraceQuoteCursor): boolean {
  if (at + 1 >= value.length) return false
  const next = value.charCodeAt(at + 1)
  return (next === SPACE || isAsciiPunctuation(next)) && !inQuotedBrace(value, at, cursor)
}

/** Whether the character `at` of a text takes a backslash whatever the reparse finds: C2-W-097, C2-W-098. */
export function alwaysEscaped(value: string, at: number, flags: number, cursor: BraceQuoteCursor): boolean {
  const code = value.charCodeAt(at)
  return (code === BACKSLASH && doubles(value, at, cursor)) ||
    ((flags & IN_CELL) !== 0 && code === PIPE && !quotedPipeAlreadyEscaped(value, at, cursor))
}

/** Whether a character of `value` can take a backslash by `alwaysEscaped`. */
export function mayAlwaysEscape(value: string, flags: number): boolean {
  return value.includes(ESCAPE_MARK) || ((flags & IN_CELL) !== 0 && value.includes(CELL_PIPE))
}

/** The asked offsets the scan below reaches: it stops at a repeated offset, as `escaped` does, and at the end of the value. */
export function askedPrefix(escapes: readonly number[], length: number): readonly number[] {
  for (let index = 0; index < escapes.length; index++) {
    const at = escapes[index]!
    if (at >= length || (index > 0 && at <= escapes[index - 1]!)) return escapes.slice(0, index)
  }
  return escapes
}

/** The offsets of `node` that take a backslash: those asked for and those of C2-W-097, C2-W-098. */
export function escapeOffsets(w: TextEscapes, node: TextNode, flags: number): readonly number[] {
  const value = node.value
  const escapes = w.escapes.get(node) ?? []
  if (!mayAlwaysEscape(value, flags)) return askedPrefix(escapes, value.length)
  const out: number[] = []
  let next = 0
  const cursor: BraceQuoteCursor = { at: 0, brace: false, quote: 0 }
  for (let at = 0; at < value.length; at++) {
    const asked = next < escapes.length && escapes[next] === at
    if (asked) next++
    if (asked || alwaysEscaped(value, at, flags, cursor)) out.push(at)
  }
  return out
}

/** The text `value[from, to)` with the backslashes it needs. Ascending parts of one value share a `cursor`. */
export function escaped(w: TextTrace, node: TextNode, value: string, from: number, to: number, flags: number,
  cursor?: BraceQuoteCursor): string {
  const escapes = w.escapes.get(node) ?? []
  const trace = w.escapeTrace
  if (!mayAlwaysEscape(value, flags)) {
    let out = ''
    let start = from
    let previous = -1
    for (let index = firstFrom(escapes, from); index < escapes.length && escapes[index]! < to; index++) {
      const at = escapes[index]!
      if (at === previous) break
      out += `${value.slice(start, at)}${backslash(trace, node, at)}`
      start = at
      previous = at
    }
    return out + value.slice(start, to)
  }
  return escapedAlways(trace, node, escapes, from, to, flags, cursor)
}

/** `escaped` where the flags make some characters take a backslash whatever `escapes` holds. */
export function escapedAlways(trace: Writer['escapeTrace'], node: TextNode, escapes: readonly number[], from: number, to: number,
  flags: number, cursor: BraceQuoteCursor = { at: 0, brace: false, quote: 0 }): string {
  const value = node.value
  let out = ''
  let next = firstFrom(escapes, from)
  let start = from
  for (let at = from; at < to; at++) {
    const asked = next < escapes.length && escapes[next] === at
    if (asked) next++
    if (!asked && !alwaysEscaped(value, at, flags, cursor)) continue
    out += `${value.slice(start, at)}${asked ? backslash(trace, node, at) : '\\'}`
    start = at
  }
  return out + value.slice(start, to)
}

export function backslash(trace: Writer['escapeTrace'], node: TextNode, at: number): string {
  if (trace === null) return '\\'
  trace.written.push([node, at])
  return trace.mark
}

/** The index of the first entry of the ascending list `offsets` that is not below `from`. */
export function firstFrom(offsets: readonly number[], from: number): number {
  let low = 0
  let high = offsets.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (offsets[middle]! < from) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * The offset in the value of the text `node` behind the `bytes` UTF-8 bytes of its spelling that
 * start at the offset `from`, or -1 where no character of the value ends there.
 */
export function spelledEnd(w: TextEscapes, node: TextNode, from: number, bytes: number, flags: number): number {
  const value = node.value
  const escapes = w.escapes.get(node) ?? []
  let next = firstFrom(escapes, from)
  let rest = bytes
  let at = from
  const cursor: BraceQuoteCursor = { at: 0, brace: false, quote: 0 }
  for (; rest > 0 && at < value.length; at++) {
    const asked = next < escapes.length && escapes[next] === at
    if (asked) next++
    rest -= unitBytes(value, at) + (asked || alwaysEscaped(value, at, flags, cursor) ? 1 : 0)
  }
  return rest === 0 ? at : -1
}

/** The UTF-8 byte offset, in the spelling of the text `node`, of each of the ascending offsets `wanted` of its value. */
export function spelledBytes(w: TextEscapes, node: TextNode, wanted: readonly number[], flags: number): number[] {
  const value = node.value
  const escapes = w.escapes.get(node) ?? []
  const out: number[] = []
  const cursor: BraceQuoteCursor = { at: 0, brace: false, quote: 0 }
  let next = 0
  let bytes = 0
  for (let at = 0, index = 0; index < wanted.length && at < value.length; at++) {
    const asked = next < escapes.length && escapes[next] === at
    if (asked) next++
    const slash = asked || alwaysEscaped(value, at, flags, cursor) ? 1 : 0
    if (at === wanted[index]) {
      out.push(bytes + slash)
      index++
    }
    bytes += unitBytes(value, at) + slash
  }
  return out
}

export function textNode(w: TextWriter, node: TextNode, flags: number): string {
  const value = node.value
  const points = (flags & IN_CELL) !== 0 ? w.wrapPoints?.get(node) : undefined
  if (points === undefined && !w.escapes.has(node) && !mayAlwaysEscape(value, flags)) return value
  let out = ''
  let from = 0
  const cursor: BraceQuoteCursor = { at: 0, brace: false, quote: 0 }
  for (const point of points ?? []) {
    // C2-L-021: the joining space before the fragment is the line break of the continuation row.
    out += `${escaped(w, node, value, from, Math.max(from, point - 1), flags, cursor)}\n`
    from = point
  }
  return out + escaped(w, node, value, from, value.length, flags, cursor)
}
