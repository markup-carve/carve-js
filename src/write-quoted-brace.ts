// Opaque quoted attribute values keep their authored backslashes.
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { BRACE_CLOSE, BRACE_OPEN, ESCAPE_CODE, ESCAPE_MARK, isAttributeQuote } from './write-tables.ts'

export interface BraceQuoteCursor {
  at: number
  brace: boolean
  quote: number
}

/** C2-I-033: a quoted brace value is opaque, including its backslashes. */
export function inQuotedBrace(value: string, at: number, cursor: BraceQuoteCursor): boolean {
  while (cursor.at < at) {
    const code = value.charCodeAt(cursor.at)
    if (cursor.quote !== 0) {
      if (code === ESCAPE_CODE) {
        cursor.at += 2
        continue
      }
      if (code === cursor.quote) cursor.quote = 0
    } else if (code === BRACE_OPEN) cursor.brace = true
    else if (code === BRACE_CLOSE) cursor.brace = false
    else if (cursor.brace && isAttributeQuote(code)) cursor.quote = code
    cursor.at++
  }
  return cursor.quote !== 0
}

/** An opaque quoted value keeps its authored backslash, which also shields the pipe in a table cell. */
export function quotedPipeAlreadyEscaped(value: string, at: number, cursor: BraceQuoteCursor): boolean {
  if (value[at - 1] !== ESCAPE_MARK || !inQuotedBrace(value, at, cursor)) return false
  let backslashes = 0
  for (let before = at - 1; before >= 0 && value[before] === ESCAPE_MARK; before--) backslashes++
  return backslashes % 2 === 1
}

/** C2-I-035: only an intact attribute can shield bracket syntax. Preserve offsets for repair requests. */
export function maskQuotedBrackets(value: string, skipAttached = false): string {
  if (!value.includes('{') || (!value.includes('[') && !value.includes(']'))) return value
  const memo = emptyMemo()
  let result: string[] | undefined
  for (let at = value.indexOf('{'); at >= 0; at = value.indexOf('{', at + 1)) {
    // A bare label closer can host an attribute. Skip only a brace outside a block already read.
    if (skipAttached && value[at - 1] === ']') continue
    const end = readAttributeBlock(value, at, value.length, memo, null)
    if (end < 0) continue
    for (let i = at + 1; i < end; i++) {
      if (value[i] === '[' || value[i] === ']') {
        result ??= value.split('')
        result[i] = ' '
      }
    }
    at = end - 1
  }
  return result?.join('') ?? value
}
