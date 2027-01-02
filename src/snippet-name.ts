// The name of a snippet (C2-B-236). Imports no other syntax module: both snippets.ts and include.ts need it.

import { HYPHEN, UNDERSCORE } from './chars.ts'
import { isAsciiDigit, isAsciiLetter } from './unicode.ts'

const NONE = -1

function isNameFirst(code: number): boolean {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === UNDERSCORE
}

/** C2-B-236: the end of the snippet name at `pos`, or NONE. */
export function snippetNameEnd(src: string, pos: number, end: number): number {
  if (pos >= end || !isNameFirst(src.charCodeAt(pos))) return NONE
  let p = pos + 1
  while (p < end && (isNameFirst(src.charCodeAt(p)) || src.charCodeAt(p) === HYPHEN)) p++
  return p
}

/** C2-B-236: whether `text` is a snippet name. */
export function isSnippetName(text: string): boolean {
  return snippetNameEnd(text, 0, text.length) === text.length
}
