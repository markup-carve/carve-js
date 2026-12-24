// C2-W-078, C2-W-095: a smart punctuation node of a planned leaf is written as its source. It reads
// back as itself where its neighbors do not lengthen its run and, for a quote, where its neighbors
// give the direction its kind names (C2-I-104, C2-I-105, C2-I-111 to C2-I-117). Every other place is
// left to the repair.
import { DOUBLE_QUOTE, EM_DASH, EN_DASH, HYPHEN_CODE, RUN_CHARACTERS, SINGLE_QUOTE } from './write-tables.ts'
import type { Node } from './ast.ts'
import { smartGlyph } from './ast-text.ts'
import { quoteOpens, readsNext } from './quote-rule.ts'
import { AFTER_NODE, BEFORE_NODE, isAsciiDigit, isWordCharacter, NO_CHARACTER } from './unicode.ts'
import { ATOM, CLOSE, ESCAPE, type Leaf, OPEN, TEXT, undecide } from './write-plan-model.ts'

const LF = 10
const NO_BREAK_SPACE = 0xa0

function isSurrogate(code: number): boolean {
  return code >= 0xd800 && code < 0xe000
}

function lastCodePoint(text: string | undefined): number | null {
  if (text === undefined || text === '') return null
  const code = text.charCodeAt(text.length - 1)
  return isSurrogate(code) ? text.codePointAt(text.length - 2) ?? null : code
}

/** C2-I-026: a braced comment counts as nothing for the neighbors of a quote. */
function isBracedComment(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at]
  return leaf.kinds[at] === ATOM && owner?.type === 'comment' && owner.form === 'braced'
}

/**
 * What the reader sees before the unit behind a mark or an atom: the glyph of a quote, the start of a content, a
 * break, a no-break space, and behind any other node that closed, AFTER_NODE (`afterNode` in inline-emit.ts).
 */
function previousOfNode(leaf: Leaf, at: number): number | null {
  const owner = leaf.owners[at]
  const kind = leaf.kinds[at]
  if (kind === ATOM && owner?.type === 'smart_punctuation') return lastCodePoint(smartGlyph(owner))
  // C2-I-104: the content of a node starts with no character before it.
  if (kind === OPEN) return NO_CHARACTER
  if (kind === CLOSE) return AFTER_NODE
  if (kind !== ATOM || owner === undefined || owner.type === 'comment') return null
  if (owner.type === 'non_breaking_space') return NO_BREAK_SPACE
  return owner.type === 'soft_break' || owner.type === 'hard_break' ? LF : AFTER_NODE
}

/** The code point of text that ends at unit `at`, the edge of the leaf, what a node leaves before it, or null. */
function previousOf(leaf: Leaf, from: number): number | null {
  let at = from
  while (at >= 0 && isBracedComment(leaf, at)) at--
  if (at < 0) return NO_CHARACTER
  if (leaf.kinds[at] !== TEXT) return previousOfNode(leaf, at)
  const code = leaf.codes[at]!
  if (!isSurrogate(code)) return code
  const high = leaf.codes[at - 1]
  if (code < 0xdc00 || high === undefined || high < 0xd800 || high >= 0xdc00 || leaf.kinds[at - 1] !== TEXT) return null
  return (high - 0xd800) * 0x400 + code - 0xdc00 + 0x10000
}

/** The code point the reader sees at unit `at`, which is the source a mark or an atom is written as, or the edge. */
function nextOf(leaf: Leaf, from: number): number | null {
  let at = from
  while (at < leaf.codes.length && isBracedComment(leaf, at)) at++
  if (at >= leaf.codes.length) return NO_CHARACTER
  const code = leaf.codes[at]!
  if (!isSurrogate(code)) return code
  const low = leaf.codes[at + 1]
  if (code >= 0xdc00 || low === undefined || low < 0xdc00 || low >= 0xe000) return null
  return (code - 0xd800) * 0x400 + low - 0xdc00 + 0x10000
}

/** C2-I-104, C2-I-105: the reader's `singleQuoteKind` in typography.ts. */
function singleQuoteKind(previous: number, next: number): string {
  if (isAsciiDigit(next) || (isWordCharacter(previous) && isWordCharacter(next))) return 'apostrophe'
  return quoteOpens(previous, next) ? 'left_single_quote' : 'right_single_quote'
}

/** What a quote sees of the node at unit `at` behind it (`nodeNeighbor` in typography.ts), or null. */
function nextNode(leaf: Leaf, at: number): number | null {
  const kind = leaf.kinds[at]
  if (kind === CLOSE) return NO_CHARACTER
  if (kind === ESCAPE) return leaf.codes[at + 1] ?? null
  if (kind === OPEN) return BEFORE_NODE
  const type = leaf.owners[at]?.type
  if (type === 'comment') return null
  if (type === 'smart_punctuation') return leaf.codes[at]!
  return type === 'soft_break' || type === 'hard_break' || type === 'non_breaking_space' ? LF : BEFORE_NODE
}

/**
 * C2-I-104, C2-I-105: the kind a straight quote reads back as. A node behind it is no word character, so it makes no
 * apostrophe; a digit written by a node is left to the repair.
 */
function quoteKind(leaf: Leaf, end: number, source: string, previous: number, next: number): string | null {
  let at = end
  while (at < leaf.codes.length && isBracedComment(leaf, at)) at++
  if (at >= leaf.kinds.length || leaf.kinds[at] === TEXT) return textQuoteKind(source, previous, next)
  if (source === SINGLE_QUOTE && isAsciiDigit(next)) return null
  const neighbor = nextNode(leaf, at)
  if (neighbor === null && readsNext(previous)) return null
  return textQuoteKind(source, previous, neighbor ?? NO_CHARACTER)
}

/** C2-I-104, C2-I-105: the kind the reader gives a straight quote `source` between two characters. */
export function textQuoteKind(source: string, previous: number, next: number): string {
  if (source === DOUBLE_QUOTE) return quoteOpens(previous, next) ? 'left_double_quote' : 'right_double_quote'
  return singleQuoteKind(previous, next)
}

function isRunCharacter(code: number): boolean {
  return code >= 0 && code < 128 && RUN_CHARACTERS.includes(String.fromCharCode(code))
}

/** Whether the smart punctuation `node`, written at `[at, end)`, reads back as itself. */
function readsBack(leaf: Leaf, at: number, end: number, node: Node): boolean {
  if (node.type !== 'smart_punctuation') return false
  const previous = previousOf(leaf, at - 1)
  const next = nextOf(leaf, end)
  if (previous === null || next === null) return false
  const source = node.source
  if (source === DOUBLE_QUOTE || source === SINGLE_QUOTE) return quoteKind(leaf, end, source, previous, next) === node.kind
  return !isRunCharacter(previous) && !isRunCharacter(next)
}

/** C2-W-078: the smart punctuation atoms of the leaf read back as themselves. */
export function checkSmart(leaf: Leaf, at: number, node: Node): void {
  let end = at
  while (end < leaf.codes.length && leaf.kinds[end] === ATOM && leaf.owners[end] === node) end++
  if (readsBack(leaf, at, end, node)) return
  // The first dash of a run decides the whole run, so a later one is not checked again.
  if (at > 0 && isDashUnit(leaf, at) && isDashUnit(leaf, at - 1)) return
  if (!dashRunReadsBack(leaf, at, end)) undecide(leaf, 'smart punctuation')
}

function isDashUnit(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at]
  return leaf.kinds[at] === ATOM && leaf.codes[at] === HYPHEN_CODE && owner?.type === 'smart_punctuation'
    && (owner.kind === 'en_dash' || owner.kind === 'em_dash')
}

/**
 * C2-I-111: the dashes that a run of `length` hyphens becomes: em dashes for a length divisible by three, otherwise en
 * dashes for one divisible by two, otherwise one em dash and the rest by the same rule.
 */
function dashKinds(length: number): string[] {
  const kinds: string[] = []
  let rest = length
  while (rest % EM_DASH.length !== 0 && rest % EN_DASH.length !== 0) {
    kinds.push('em_dash')
    rest -= EM_DASH.length
  }
  const kind = rest % EM_DASH.length === 0 ? 'em_dash' : 'en_dash'
  for (let count = rest / (kind === 'em_dash' ? EM_DASH.length : EN_DASH.length); count > 0; count--) kinds.push(kind)
  return kinds
}

/** C2-I-111: the dashes written side by side make one hyphen run, which splits into the same dashes. */
function dashRunReadsBack(leaf: Leaf, at: number, end: number): boolean {
  if (!isDashUnit(leaf, at)) return false
  const start = at
  let stop = end
  while (stop < leaf.codes.length && isDashUnit(leaf, stop)) stop++
  const previous = previousOf(leaf, start - 1)
  const next = nextOf(leaf, stop)
  if (previous === null || next === null || isRunCharacter(previous) || isRunCharacter(next)) return false
  const kinds: string[] = []
  for (let unit = start; unit < stop; unit++) {
    const owner = leaf.owners[unit]
    if (owner !== leaf.owners[unit - 1] && owner?.type === 'smart_punctuation') kinds.push(owner.kind)
  }
  const expected = dashKinds(stop - start)
  return kinds.length === expected.length && kinds.every((kind, index) => kind === expected[index])
}
