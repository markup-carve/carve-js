// C2-B-197: the block image line. Its shape is that of the inline image form on one line: a plain alt closes at its first
// `]`, the inline scan closes any other, and the label and the tail follow the inline clauses (C2-I-066 to C2-I-079).
import {
  APOSTROPHE, AT_SIGN, BACKSLASH, BACKTICK, BANG, BRACE_OPEN, BRACKET_CLOSE, BRACKET_OPEN, CARET, LESS, PAREN_CLOSE,
  PAREN_OPEN, QUOTE_MARK, SPACE,
} from './chars.ts'
import { imageEnd } from './inline-scan.ts'
import { attributeBlocksEnd, quotedEnd, skipSpaces } from './lines.ts'
import { isWhitespace } from './unicode.ts'

const NONE = -1

/** C2-I-076: the offset of the `]` that ends the label whose `[` is at `p`, or NONE. */
function labelClose(src: string, p: number, end: number): number {
  for (let at = p + 1; at < end; at++) {
    const code = src.charCodeAt(at)
    if (code === BRACKET_CLOSE) return at
    if (code === BACKSLASH) at++
  }
  return NONE
}

/** C2-I-079: a label of only spaces, tabs and line breaks has no key. */
function isBlank(src: string, start: number, end: number): boolean {
  for (let at = start; at < end; at++) if (!isWhitespace(src.charCodeAt(at))) return false
  return true
}

/** C2-I-013: a destination reads only the escaped parenthesis and the escaped backslash. */
function isDestinationEscape(code: number): boolean {
  return code === PAREN_OPEN || code === PAREN_CLOSE || code === BACKSLASH
}

/** C2-I-068: the offset behind a link tail whose title opens at `pos`: a quoted title, spaces and `)`; or -1. */
function titleTailEnd(src: string, pos: number, end: number): number {
  const quote = src.charCodeAt(pos)
  if (quote !== QUOTE_MARK && quote !== APOSTROPHE) return -1
  const after = quotedEnd(src, pos, end, quote)
  if (after < 0) return -1
  // C2-I-068: spaces may follow the title, and a tab is no space (C2-I-069).
  let p = after
  while (p < end && src.charCodeAt(p) === SPACE) p++
  return p < end && src.charCodeAt(p) === PAREN_CLOSE ? p + 1 : -1
}

/**
 * C2-I-066 to C2-I-069: the offset behind the link tail whose `(` is at `pos`, or -1. The destination
 * runs to whitespace with its parentheses balanced or escaped, and a title stands after exactly one space.
 */
function linkTailEnd(src: string, pos: number, end: number): number {
  let depth = 0
  let p = pos + 1
  for (; p < end && !isWhitespace(src.charCodeAt(p)); p++) {
    const code = src.charCodeAt(p)
    if (code === PAREN_OPEN) depth++
    else if (code === PAREN_CLOSE && depth-- === 0) return p + 1
    else if (code === BACKSLASH && isDestinationEscape(src.charCodeAt(p + 1))) p++
  }
  return depth === 0 && p < end && src.charCodeAt(p) === SPACE ? titleTailEnd(src, p + 1, end) : -1
}

/** C2-I-072, C2-I-076 to C2-I-079: the offset behind the label of the image whose alt closes at `close`, or -1. */
function imageLabelEnd(src: string, altStart: number, close: number, end: number): number {
  const first = src.charCodeAt(close + 2)
  // C2-I-078: a label that starts with an at-sign or a caret is no reference label.
  if (first === AT_SIGN || first === CARET) return NONE
  const labelEnd = labelClose(src, close + 1, end)
  if (labelEnd === NONE) return NONE
  // C2-I-072: a collapsed reference takes its key from the alt, which must not fold to nothing.
  const blank = labelEnd === close + 2 ? isBlank(src, altStart, close) : isBlank(src, close + 2, labelEnd)
  return blank ? NONE : labelEnd + 1
}

/** Whether `code` can start an atom or a bracket in the alt. */
function needsInlineScan(code: number): boolean {
  return code === BACKSLASH || code === BACKTICK || code === BRACE_OPEN || code === LESS || code === BRACKET_OPEN
}

/** The offset behind the image form at `pos` on the line that ends at `end`, or -1. */
function imageFormEnd(src: string, pos: number, end: number): number {
  // Whether a `%%` is a comment or text takes the reads of the inline scan (C2-I-074, C2-I-077).
  if (src.slice(pos, end).includes('%%')) return imageEnd(src, pos, end)
  const altStart = pos + 2
  let close = altStart
  for (; close < end && src.charCodeAt(close) !== BRACKET_CLOSE; close++) {
    // Where such an alt closes is for the inline scan to say: a second reading of its brackets would drift from it.
    if (needsInlineScan(src.charCodeAt(close))) return imageEnd(src, pos, end)
  }
  if (close + 1 >= end) return NONE
  const code = src.charCodeAt(close + 1)
  if (code === PAREN_OPEN) return linkTailEnd(src, close + 1, end)
  return code === BRACKET_OPEN ? imageLabelEnd(src, altStart, close, end) : NONE
}

/** C2-B-197: exactly one image form, `![alt](destination)` or `![alt][label]`, with optional glued brace blocks. */
export function isImageOnly(src: string, pos: number, end: number): boolean {
  if (pos + 1 >= end || src.charCodeAt(pos) !== BANG || src.charCodeAt(pos + 1) !== BRACKET_OPEN) return false
  const p = imageFormEnd(src, pos, end)
  return p >= 0 && skipSpaces(src, attributeBlocksEnd(src, p, end), end) === end
}
