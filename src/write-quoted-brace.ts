// Opaque quoted attribute values keep their authored backslashes.
import { BRACE_CLOSE, BRACE_OPEN, isAttributeQuote } from './write-tables.ts'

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
      if (code === 92) {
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
  if (value[at - 1] !== '\\' || !inQuotedBrace(value, at, cursor)) return false
  let backslashes = 0
  for (let before = at - 1; before >= 0 && value[before] === '\\'; before--) backslashes++
  return backslashes % 2 === 1
}
