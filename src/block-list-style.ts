import { DIGIT_0, DIGIT_9, HYPHEN, LOWER_A, LOWER_I, PAREN_CLOSE, STAR, UPPER_I } from './chars.ts'
import { BULLET_LIST, FLAG_ALPHA, FLAG_PAREN, FLAG_ROMAN, FLAG_STAR, FLAG_UPPER, ORDERED_LIST } from './kinds.ts'
import { orderedDelimiter, romanLetterValue } from './lines.ts'
import type { BlockState } from './state.ts'

export const LIST_BOUNDARY_BLANKS = 3

export function bulletStyle(src: string, pos: number): number {
  return src.charCodeAt(pos) === STAR ? FLAG_STAR : 0
}

export function orderedStyle(state: BlockState, top: number, delimiter: number): number {
  const pos = state.cursor.pos
  const style = state.src.charCodeAt(delimiter) === PAREN_CLOSE ? FLAG_PAREN : 0
  const first = state.src.charCodeAt(pos)
  if (delimiter === pos || (first >= DIGIT_0 && first <= DIGIT_9)) return style
  return letterFlags(state, top, pos, delimiter, style)
}

/** C2-B-049: check the marker against the list before closing any containers. */
export function continuesList(state: BlockState, top: number, end: number): boolean {
  const { containers, cursor, src } = state
  const first = src.charCodeAt(cursor.pos)
  if (first === HYPHEN || first === STAR) {
    return containers.kind[top] === BULLET_LIST && containers.style[top] === bulletStyle(src, cursor.pos)
  }
  return containers.kind[top] === ORDERED_LIST &&
    containers.style[top] === orderedStyle(state, top, orderedDelimiter(src, cursor.pos, end))
}

/** The style flags of an ordered marker of letters that starts at `pos`, added to `style`. */
function letterFlags(state: BlockState, top: number, pos: number, delimiter: number, style: number): number {
  const first = state.src.charCodeAt(pos)
  const flags = first < LOWER_A ? style | FLAG_UPPER : style
  const single = delimiter - pos === 1
  const sibling = siblingStyle(state, top, flags, single, romanLetterValue(first) > 0)
  if (sibling !== 0) return flags | sibling
  return flags | (single && first !== LOWER_I && first !== UPPER_I ? FLAG_ALPHA : FLAG_ROMAN)
}

/**
 * The style an open list of the same case and delimiter gives a letter marker, or 0: a single roman letter
 * is roman (C2-B-038) and any single letter alphabetic (C2-B-039). Three blank lines end the list (C2-B-052).
 */
function siblingStyle(state: BlockState, top: number, style: number, single: boolean, roman: boolean): number {
  const containers = state.containers
  if (containers.kind[top] !== ORDERED_LIST || state.above.blankCount >= LIST_BOUNDARY_BLANKS) return 0
  const open = containers.style[top]!
  if ((open & (FLAG_PAREN | FLAG_UPPER)) !== style) return 0
  if ((open & FLAG_ROMAN) !== 0 && roman) return FLAG_ROMAN
  return (open & FLAG_ALPHA) !== 0 && single ? FLAG_ALPHA : 0
}
