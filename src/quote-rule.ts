// C2-I-104: the direction of a straight quote from its two neighbors. The parser, the writer's read-back check and
// `smartTypographyTree` share it.
import {
  CHARACTER_CLASSES, CLASS_QUOTE_CLOSES_BEFORE, CLASS_QUOTE_OPENS_AFTER, CLASS_QUOTE_READS_NEXT, CLASS_QUOTE_READS_PUNCTUATION,
} from './inline-tables.ts'
import { isBoundarySpace } from './unicode.ts'

const ASCII = 128
const LEFT_SINGLE = 0x2018
const LEFT_DOUBLE = 0x201c

function inClass(code: number, mask: number): boolean {
  return code >= 0 && code < ASCII && (CHARACTER_CLASSES[code]! & mask) !== 0
}

/** Whether the quote behind `previous` needs its next neighbor: only a colon and an equals sign ask for it. */
export function readsNext(previous: number): boolean {
  return inClass(previous, CLASS_QUOTE_READS_NEXT)
}

/**
 * Whether a quote opens. `next` is NO_CHARACTER at the end of the content and before a closing mark or bracket, a
 * whitespace character before a break, and BEFORE_NODE before an opening mark, an opening bracket or an atom.
 */
export function quoteOpens(previous: number, next: number): boolean {
  if (readsNext(previous)) {
    // A value behind an equals sign may start with punctuation, as in `ext=".crv"`.
    return !isBoundarySpace(next) && !(inClass(previous, CLASS_QUOTE_READS_PUNCTUATION) && inClass(next, CLASS_QUOTE_CLOSES_BEFORE))
  }
  return isBoundarySpace(previous) || previous === LEFT_SINGLE || previous === LEFT_DOUBLE || inClass(previous, CLASS_QUOTE_OPENS_AFTER)
}
