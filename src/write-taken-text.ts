// Repairs for the text behind a node that took that text into its content (C2-W-093, C2-W-125).
import type { Node, TextNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { CLOSING_MARKS } from './write-closing-marks.ts'
import { escapeAt, isEscaped } from './write-compare-values.ts'
import { codePointBefore } from './unicode.ts'
import { canOpenBare, CLOSE_BRACE, isBareMark, OPEN_BRACE } from './write-tables.ts'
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
 * is the last one once it asks for nothing new, and beside a quoted attribute value in the same leaf, which no escaped
 * opener leaves intact.
 */
function ownOpenerTookCloser(c: Check, es: readonly Node[], i: number): boolean {
  const node = es[i - 1]
  const mark = node === undefined ? undefined : CLOSING_MARKS.get(node.type)
  if (c.rescueRound || node === undefined || mark === undefined || !endsWithOwnMark(c, node)) return false
  if (!closesNothing(c, es, i, mark) || holdsQuotedValue(c, es)) return false
  return escapesBrace(c, node, (next) => (next ?? mark) === mark) && !textsBelow(node).some((text) => holdsOpenBrace(c, text, mark))
}

/** Whether the text `es[i]` starts with a `}` or the closer `mark}` that nothing around it can take (C2-W-125). */
function closesNothing(c: Check, es: readonly Node[], i: number, mark: string): boolean {
  const behind = es[i]
  if (behind?.type !== 'text') return false
  const closer = behind.value.startsWith(mark + CLOSE_BRACE)
  // A brace behind the `}` can open. C2-I-057: a later mark would pair with the mark of the closer.
  if (closer ? markBehind(c, es, i, mark) : !/^\}(?!\{)/u.test(behind.value)) return false
  const taker = closer ? mark : ''
  if (openerBefore(c, es, i - 1, taker)) return false
  return !c.around.some(([nodes, at]) => (closer && startsWithCloser(nodes[at], behind)) || openerBefore(c, nodes, at, taker))
}

/** Whether a text of the leaf around `es` holds a quoted attribute value. Code and other blocks hold none that could open here. */
function holdsQuotedValue(c: Check, es: readonly Node[]): boolean {
  const leaf = c.around[0]?.[0] ?? es
  let holds = c.quotedValues.get(leaf)
  if (holds === undefined) {
    holds = leaf.some((node) => (node.type === 'text' ? [node] : textsBelow(node)).some((text) => opensQuotedValue(c, text)))
    c.quotedValues.set(leaf, holds)
  }
  return holds
}

function opensQuotedValue(c: Check, text: TextNode): boolean {
  for (const match of text.value.matchAll(/=[ \t]*["']/gu)) if (!isEscaped(c, text, match.index + match[0].length - 1)) return true
  return false
}

/** Whether `mark` stands behind the first character of the text `es[i]` or in the text of a later node, at any depth. */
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
    if (node === undefined) continue
    const texts = node.type === 'text' ? [node] : textsBelow(node)
    if (texts.some((text) => text.value.includes(mark))) return at
  }
  return -1
}

/** Whether the text of the list `nodes` itself holds a `{` or a `mark` that can still open, before `nodes[end]`. */
function openerBefore(c: Check, nodes: readonly Node[], end: number, mark: string): boolean {
  const byMark = c.openersBefore.get(nodes) ?? new Map<string, { end: number, found: boolean }>()
  c.openersBefore.set(nodes, byMark)
  const seen = byMark.get(mark) ?? { end: 0, found: false }
  for (; seen.end < end && !seen.found; seen.end++) {
    const node = nodes[seen.end]
    seen.found = node?.type === 'text' && (leavesBraceOpen(c, node) || (isBareMark(mark) && holdsOpenMark(c, node, mark)))
  }
  byMark.set(mark, seen)
  return seen.found
}

/** C2-I-047: whether `text` holds an unescaped bare `mark` that can open. A mark at the end of the text can. */
function holdsOpenMark(c: Check, text: TextNode, mark: string): boolean {
  const { value } = text
  for (let at = value.indexOf(mark); at >= 0; at = value.indexOf(mark, at + 1)) {
    const next = value.codePointAt(at + 1)
    if ((next === undefined || canOpenBare(codePointBefore(value, at), next)) && !isEscaped(c, text, at)) return true
  }
  return false
}

/** Whether `text` holds an unescaped `{` that opens a braced pair, or an attribute block that the text does not close. */
function leavesBraceOpen(c: Check, text: TextNode): boolean {
  const { value } = text
  for (let at = value.indexOf(OPEN_BRACE); at >= 0; at = value.indexOf(OPEN_BRACE, at + 1)) {
    if (!/^(?:[ \t\n]|[^/*_~=^,+%"'{}-][^{}"']*\})/u.test(value.slice(at + 1)) && !isEscaped(c, text, at)) return true
  }
  return false
}

function holdsOpenBrace(c: Check, text: TextNode, mark = ''): boolean {
  const opener = OPEN_BRACE + mark
  for (let at = text.value.indexOf(opener); at >= 0; at = text.value.indexOf(opener, at + 1)) {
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
