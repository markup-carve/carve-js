// C2-W-117: steps of the inline comparison over what a supplied tree loses, so that it goes on behind it.
import type { Cursor } from './write-inline-compare.ts'
import type { Check } from './write-check-state.ts'
import type { Node, TextNode } from './ast.ts'

/** Whether `node` has a field besides its value. */
export function hasAuthoredTextFields(node: TextNode): boolean {
  return node.lang !== undefined || node.dir !== undefined || node.metadata !== undefined ||
    node.attrs !== undefined || node.data !== undefined
}

/**
 * A leading space or tab of supplied text can be lost at a paragraph start while the rest of the
 * text joins the next node in the read-back parse. Continue at the surviving suffix so later
 * constructs and fields are still compared (C2-W-117).
 */
export function stepOverLostText(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const expected = es[at.i]
  const actual = as[at.j]
  if (expected?.type !== 'text' || at.vi !== 0) return false
  const kept = expected.value.replace(/^[ \t]+/, '')
  if (kept.length === expected.value.length) return false
  // A text of blanks alone leaves nothing, so any node can stand in the parse where it stood.
  if (kept !== '' && (actual?.type !== 'text' || !actual.value.startsWith(kept, at.aj))) return false
  if (hasAuthoredTextFields(expected)) {
    const last = c.losses.length - 1
    if (c.losses[last]?.[0] === expected) c.losses[last] = [expected, '']
  }
  at.i++
  at.aj += kept.length
  if (actual?.type === 'text' && at.aj === actual.value.length) {
    at.j++
    at.aj = 0
  }
  return true
}

/** C2-W-059: a line comment takes the backslash of the hard break behind it in a cell, whose row then joins with a space. */
export function stepOverCommentedBreak(es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const comment = es[at.i - 1]
  const taken = as[at.j - 1]
  const actual = as[at.j]
  if (es[at.i]?.type !== 'hard_break' || comment?.type !== 'comment' || taken?.type !== 'comment' || at.aj !== 0 ||
    comment.form !== 'line' || !taken.value.endsWith('\\') || actual?.type !== 'text' || !actual.value.startsWith(' ')) return false
  at.i++
  at.vi = 0
  if (actual.value === ' ') at.j++
  else at.aj = 1
  return true
}
