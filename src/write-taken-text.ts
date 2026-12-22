// Repairs for the text behind a node that took that text into its content (C2-W-093, C2-W-125).
import type { Node } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { CLOSING_MARKS } from './write-closing-marks.ts'
import { escapeAt, isEscaped } from './write-compare-values.ts'
import { OPEN_BRACE } from './write-tables.ts'
import { lastText, textsBelow } from './write-text-nodes.ts'

/**
 * A case-one brace in the node before this text has already repaired the same closer overlap: a braced opener of that
 * node's own mark took its closer, as the text starts with the mark or the content of the node ends with it (carve#8499).
 */
export function earlierBraceRepair(c: Check, es: readonly Node[], i: number, at: number): boolean {
  const before = es[i - 1]
  const current = es[i]
  if (!c.stageB || at !== 0 || before === undefined || current === undefined) return false
  // C2-W-125, case five: a closer of the node around both is a repair of its own.
  if (!startsWithCloser(before, current) && (!endsWithOwnMark(c, before) || startsWithCloser(c.owner, current))) return false
  const mark = CLOSING_MARKS.get(before.type)
  // C2-W-010: read per text, since a scan of all escapes of the round would repeat for every node.
  return textsBelow(before).some((text) => [...c.marks.get(text) ?? []].some(([offset, escaped]) =>
    escaped && text.value[offset] === OPEN_BRACE && (text.value[offset + 1] ?? mark) === mark))
}

/** Whether the content of `owner` ends with its own closing mark, unescaped. */
export function endsWithOwnMark(c: Check, owner: Node): boolean {
  const mark = CLOSING_MARKS.get(owner.type)
  const last = mark === undefined ? null : lastText(owner)
  return mark !== undefined && last !== null && last.value.endsWith(mark) && !isEscaped(c, last, last.value.length - 1)
}

/** Whether `next` is text that starts with the closing mark of `node`. */
export function startsWithCloser(node: Node | null, next: Node | undefined): boolean {
  const mark = node === null ? undefined : CLOSING_MARKS.get(node.type)
  return mark !== undefined && next?.type === 'text' && next.value.startsWith(mark)
}

/** The node before `es[i]` took the text at `at` into its content; true where a repair of this round closes it again. */
export function repairTakenText(c: Check, es: readonly Node[], i: number, at: number): boolean {
  if (earlierBraceRepair(c, es, i, at)) return true
  const before = es[i - 1]
  const text = es[i]
  // C2-W-093: a mark that starts this text closed the node in place of the node's own.
  if (at !== 0 || before === undefined || text?.type !== 'text' || !startsWithCloser(before, text) || !escapeAt(c, text, 0)) return false
  const placed = c.escapes.at(-1)
  if (placed !== undefined) c.behind.set(placed, before)
  return true
}
