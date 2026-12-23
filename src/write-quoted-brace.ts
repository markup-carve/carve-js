// Opaque quoted attribute values keep their authored backslashes.
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { escaped } from './pair-marks.ts'
import { BRACE_CLOSE, BRACE_OPEN, ESCAPE_CODE, ESCAPE_MARK, isAttributeQuote } from './write-tables.ts'

export interface BraceQuoteCursor {
  at: number
  brace: boolean
  quote: number
}

/**
 * C2-I-033: a quoted brace value is opaque, including its backslashes. In `written` source a backslash before it also
 * keeps a brace or a quote from opening one.
 */
export function inQuotedBrace(value: string, at: number, cursor: BraceQuoteCursor, written = false): boolean {
  while (cursor.at < at) {
    const code = value.charCodeAt(cursor.at)
    if (cursor.quote !== 0) {
      if (code === ESCAPE_CODE) {
        cursor.at += 2
        continue
      }
      if (code === cursor.quote) cursor.quote = 0
    } else if (written && code === ESCAPE_CODE) cursor.at++
    else if (code === BRACE_OPEN) cursor.brace = true
    else if (code === BRACE_CLOSE) cursor.brace = false
    else if (cursor.brace && isAttributeQuote(code)) cursor.quote = code
    cursor.at++
  }
  return cursor.quote !== 0
}

/** Visits the pair marks in the quoted values of the intact attribute block from `start` to `end`. */
export function visitQuotedMarks(source: string, start: number, end: number, visit: (at: number) => void): void {
  const cursor = { at: start, brace: false, quote: 0 }
  for (let at = start + 1; at < end; at++) {
    if (/[_=~*]/.test(source.charAt(at)) && inQuotedBrace(source, at, cursor)) visit(at)
  }
}

/** The pair marks of `text`, which stands at `base`, in the quoted values of its intact attribute blocks. */
export function quotedPairMarks(text: string, base: number): Set<number> {
  const quoted = new Set<number>()
  const memo = emptyMemo()
  for (let at = text.indexOf('{'); at >= 0; at = text.indexOf('{', at + 1)) {
    const end = escaped(text, at) ? -1 : readAttributeBlock(text, at, text.length, memo, null)
    if (end < 0) continue
    visitQuotedMarks(text, at, end, (mark) => { quoted.add(base + mark) })
    at = end - 1
  }
  return quoted
}

/** An opaque quoted value keeps its authored backslash, which also shields the pipe in a table cell. */
export function quotedPipeAlreadyEscaped(value: string, at: number, cursor: BraceQuoteCursor): boolean {
  if (value[at - 1] !== ESCAPE_MARK || !inQuotedBrace(value, at, cursor)) return false
  let backslashes = 0
  for (let before = at - 1; before >= 0 && value[before] === ESCAPE_MARK; before--) backslashes++
  return backslashes % 2 === 1
}

// A matched label can host an attribute. An unmatched closer will be escaped
// in this round and leaves the following attribute independent.
class AttributeCursor {
  private depth: number | undefined

  constructor(depth: number | undefined) {
    this.depth = depth
  }

  next(value: string, from: number): number {
    if (this.depth === undefined) return value.indexOf('{', from)
    for (let at = from; at < value.length; at++) {
      if (value[at] === '{') return at
      if (value[at] === '[') this.depth++
      if (this.depth > 0 && value[at] === ']') {
        this.depth--
        if (value[at + 1] === '{' && value[at - 1] !== '[') at++
      }
    }
    return -1
  }
}

/** C2-I-035: only an intact attribute can shield bracket syntax. Preserve offsets for repair requests. */
export function maskQuotedBrackets(value: string, depth?: number, original = value): string {
  if (!value.includes('{') || (!original.includes('[') && !original.includes(']'))) return value
  const memo = emptyMemo()
  let result: string[] | undefined
  const cursor = new AttributeCursor(depth)
  for (let at = cursor.next(value, 0); at >= 0; at = cursor.next(value, at + 1)) {
    const end = readAttributeBlock(value, at, value.length, memo, null)
    if (end < 0) continue
    for (let i = at + 1; i < end; i++) {
      if (original[i] === '[' || original[i] === ']') {
        result ??= value.split('')
        result[i] = ' '
      }
    }
    at = end - 1
  }
  return result?.join('') ?? value
}
