// Repairs for the text behind a node that took that text into its content (C2-W-093, C2-W-125).
import type { Node, TextNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { CLOSING_MARKS } from './write-closing-marks.ts'
import { escapeAt, isEscaped } from './write-compare-values.ts'
import { CLOSE_BRACE, OPEN_BRACE } from './write-tables.ts'
import { lastText, textsBelow } from './write-text-nodes.ts'

/** A case-one brace in the node before this text has already repaired the same closer overlap. */
export function earlierBraceRepair(c: Check, es: readonly Node[], i: number, at: number): boolean {
  const before = es[i - 1]
  const current = es[i]
  if (!c.stageB || at !== 0 || before === undefined || current === undefined) return false
  if (startsWithCloser(before, current)) return escapesBrace(c, before, () => true)
  return ownOpenerTookCloser(c, es, i)
}

/**
 * The content of the node before `es[i]` ends with its own mark, and a braced opener in it that this round escapes took
 * its closer. The text `es[i]`, a `}` or that closer again, then opens and closes nothing once the node closes in place
 * (carve#8499). The text still asks where the kind rescue (C2-W-088) could not make up for it: in a repeated round, which
 * is the last one once it asks for nothing new, and beside a quoted attribute value, which no escaped opener leaves intact.
 */
function ownOpenerTookCloser(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i - 1]
  const mark = node === undefined ? undefined : CLOSING_MARKS.get(node.type)
  if (c.rescueRound || node === undefined || mark === undefined || !endsWithOwnMark(c, node)) return false
  if (!closesNothing(c, es, i, mark) || holdsQuotedValue(c)) return false
  return escapesBrace(c, node, (next) => (next ?? mark) === mark)
}

/** Whether the text `es[i]` starts with a `}` or the closer `mark}` that nothing around it can take (C2-W-125). */
function closesNothing(c: Check, es: readonly Node[], i: number, mark: string): boolean {
  const behind = es[i]
  if (behind?.type !== 'text') return false
  const closer = behind.value.startsWith(mark + CLOSE_BRACE)
  // A brace behind the `}` can open. C2-I-057: a later mark would pair with the mark of the closer.
  if (closer ? markBehind(c, es, i, mark) : !/^\}(?!\{)/u.test(behind.value)) return false
  if (openBraceBefore(c, es, i - 1)) return false
  return !c.around.some(([nodes, at]) => (closer && startsWithCloser(nodes[at], behind)) || openBraceBefore(c, nodes, at))
}

function holdsQuotedValue(c: Check): boolean {
  c.quotedValue ??= c.source !== null && /=[ \t]*["']/u.test(c.source)
  return c.quotedValue
}

/** Whether `mark` stands behind the first character of the text `es[i]` or in a later text of the list. */
function markBehind(c: Check, es: readonly Node[], i: number, mark: string): boolean {
  const byMark = c.lastMarks.get(es) ?? new Map<string, number>()
  c.lastMarks.set(es, byMark)
  const last = byMark.get(mark) ?? lastTextWith(es, mark)
  byMark.set(mark, last)
  const text = es[i]
  return last > i || (last === i && text?.type === 'text' && text.value.includes(mark, 1))
}

function lastTextWith(es: readonly Node[], mark: string): number {
  for (let at = es.length - 1; at >= 0; at--) {
    const node = es[at]
    if (node?.type === 'text' && node.value.includes(mark)) return at
  }
  return -1
}

/** Whether the text of the list `nodes` itself holds an unescaped `{` before `nodes[end]`. */
function openBraceBefore(c: Check, nodes: readonly Node[], end: number): boolean {
  const seen = c.openBraces.get(nodes) ?? { end: 0, found: false }
  for (; seen.end < end && !seen.found; seen.end++) {
    const node = nodes[seen.end]
    seen.found = node?.type === 'text' && holdsOpenBrace(c, node)
  }
  c.openBraces.set(nodes, seen)
  return seen.found
}

function holdsOpenBrace(c: Check, text: TextNode): boolean {
  for (let at = text.value.indexOf(OPEN_BRACE); at >= 0; at = text.value.indexOf(OPEN_BRACE, at + 1)) {
    if (!isEscaped(c, text, at)) return true
  }
  return false
}

/** Whether this round escapes a `{` in the text of `node` whose next character `takes` accepts. */
function escapesBrace(c: Check, node: Node, takes: (next: string | undefined) => boolean): boolean {
  // C2-W-010: read per text, since a scan of all escapes of the round would repeat for every node.
  return textsBelow(node).some((text) => [...c.marks.get(text) ?? []].some(([offset, escaped]) =>
    escaped && text.value[offset] === OPEN_BRACE && takes(text.value[offset + 1])))
}

/** Whether the content of `owner` ends with its own closing mark, unescaped. */
export function endsWithOwnMark(c: Check, owner: Node): boolean {
  const mark = CLOSING_MARKS.get(owner.type)
  const last = mark === undefined ? null : lastText(owner)
  return mark !== undefined && last !== null && last.value.endsWith(mark) && !isEscaped(c, last, last.value.length - 1)
}

/** Whether `next` is text that starts with the closing mark of `node`. */
export function startsWithCloser(node: Node | undefined, next: Node | undefined): boolean {
  const mark = node === undefined ? undefined : CLOSING_MARKS.get(node.type)
  return mark !== undefined && next?.type === 'text' && next.value.startsWith(mark)
}

/** The node before `es[i]` took the text at `at` into its content; true where a repair of this round closes it again. */
export function repairTakenText(c: Check, es: readonly Node[], i: number, at: number): boolean {
  const before = es[i - 1]
  const text = es[i]
  if (at !== 0 || before === undefined || text?.type !== 'text' || !startsWithCloser(before, text)) return false
  if (c.stageB && ownOpenerTookCloser(c, es, i)) return true
  // C2-W-093: the mark that starts this text closed the node in place of the node's own.
  if (!escapeAt(c, text, 0)) return false
  const placed = c.escapes.at(-1)
  if (placed !== undefined) c.behind.set(placed, before)
  return true
}
