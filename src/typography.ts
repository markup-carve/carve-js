// Smart typography (C2-I-104 to C2-I-117). It reads the text that the scan left as text and
// writes a text span for each plain stretch and a SMART node for each match.
import { APOSTROPHE, BANG, EQUALS, GREATER, HYPHEN, LESS, LF, PLUS, QUOTE_MARK } from './chars.ts'
import { ENTER, eventTag, EXIT, SPAN } from './events.ts'
import { ESCAPE, HARD_BREAK, INLINE_COMMENT, NBSP, SMART, SOFT_BREAK } from './inline-kinds.ts'
import {
  type InlineState, TOKEN_A, TOKEN_B, TOKEN_BRACED_CLOSE, TOKEN_CLOSE, TOKEN_DELIMITER, TOKEN_END, TOKEN_START, TOKEN_TEXT,
  TOKEN_WIDTH, writeInlineEvent,
} from './inline-state.ts'
import {
  ARROW_MAX_BARS, CHARACTER_CLASSES, CLASS_SMART_TRIGGER,
  SMART_APOSTROPHE, SMART_ARROWS, SMART_EM_DASH, SMART_EN_DASH, SMART_GLYPHS, SMART_GREATER_THAN_OR_EQUAL, SMART_LEFT_DOUBLE_QUOTE,
  SMART_LEFT_SINGLE_QUOTE, SMART_LESS_THAN_OR_EQUAL, SMART_NOT_EQUAL, SMART_PLUS_MINUS,
  SMART_RIGHT_DOUBLE_QUOTE, SMART_RIGHT_SINGLE_QUOTE, SMART_RUNS,
} from './inline-tables.ts'
import { quoteOpens, readsNext } from './quote-rule.ts'
import { BEFORE_NODE, codePointAt, codePointBefore, isAsciiDigit, isWordCharacter, NO_CHARACTER } from './unicode.ts'

const ASCII = 128
const NO_MATCH = -1
// Whether a character can start a match, as bytes: the text is asked this once per character.
const TRIGGERS = Uint8Array.from(CHARACTER_CLASSES, (classes) => ((classes & CLASS_SMART_TRIGGER) === 0 ? 0 : 1))
const SMART_TRIGGER_SEARCH = new RegExp(`[${Array.from(TRIGGERS, (trigger, code) =>
  trigger === 0 ? '' : `\\x${code.toString(16).padStart(2, '0')}`).join('')}]`)

/** Offset in the source of the offset `pos` of the content. Offsets are asked for in rising order. */
export function toSource(state: InlineState, pos: number): number {
  let line = state.line
  while (line + 1 < state.lineCount && state.lineText[line + 1]! <= pos) line++
  while (line > 0 && state.lineText[line]! > pos) line--
  state.line = line
  return state.lineSource[line]! + pos - state.lineText[line]!
}

function isPlusOrHyphen(code: number): boolean {
  return code === PLUS || code === HYPHEN
}

function isComparisonNeighbor(code: number): boolean {
  return code === LESS || code === GREATER || code === EQUALS || code === BANG
}

/** C2-I-117: whether a neighbor of the run `kind` makes it text: `+-` needs its exact run, and so does a comparison sign. */
function inLongerRun(kind: number, previous: number, next: number): boolean {
  if (kind === SMART_PLUS_MINUS) return isPlusOrHyphen(previous) || isPlusOrHyphen(next)
  if (kind === SMART_NOT_EQUAL || kind === SMART_LESS_THAN_OR_EQUAL || kind === SMART_GREATER_THAN_OR_EQUAL) {
    return isComparisonNeighbor(previous) || isComparisonNeighbor(next)
  }
  return false
}

/** The character before `pos` in the text stretch that starts at `from`; before `from` it is the state's. */
function before(state: InlineState, pos: number, from: number): number {
  return pos > from ? codePointBefore(state.text, pos) : state.previous
}

/**
 * C2-I-117: the neighbor behind a run that ends its text stretch at `to`. Only a character of the same text
 * counts: a braced comment is transparent (C2-I-026), and a delimiter mark or any other node is no neighbor.
 */
function runNeighborAfter(state: InlineState, to: number): number {
  const at = tokenBehindComments(state, to)
  const pos = behindComments(state, at, to)
  return pos >= state.end || isNodeToken(state, at, pos) ? NO_CHARACTER : codePointAt(state.text, pos, state.end)
}

/** The first token from the next one on that is no comment glued to `to` or to such a comment. */
function tokenBehindComments(state: InlineState, to: number): number {
  const tokens = state.tokens
  let at = state.nextToken
  for (let pos = to; at < state.tokenLength && tokens[at] === INLINE_COMMENT && tokens[at + TOKEN_START] === pos; at += TOKEN_WIDTH) {
    pos = tokens[at + TOKEN_END]!
  }
  return at
}

/** The end of the comments before the token `at`, or `to` when there are none. */
function behindComments(state: InlineState, at: number, to: number): number {
  return at === state.nextToken ? to : state.tokens[at - TOKEN_WIDTH + TOKEN_END]!
}

function isNodeToken(state: InlineState, at: number, pos: number): boolean {
  return at < state.tokenLength && state.tokens[at + TOKEN_START] === pos && state.tokens[at] !== TOKEN_TEXT
}

/** C2-I-104: the neighbor behind a quote that ends its text stretch at `to`, as `quoteOpens` reads it. */
function quoteNeighborAfter(state: InlineState, to: number): number {
  const at = tokenBehindComments(state, to)
  const pos = behindComments(state, at, to)
  if (pos >= state.end) return NO_CHARACTER
  return isNodeToken(state, at, pos) ? nodeNeighbor(state, at) : codePointAt(state.text, pos, state.end)
}

/** What a quote sees of the token `at` that stands directly behind it. */
function nodeNeighbor(state: InlineState, at: number): number {
  const tokens = state.tokens
  const kind = tokens[at]!
  if (kind === TOKEN_CLOSE) return NO_CHARACTER
  // A closing mark names an earlier token as its partner.
  if (kind >= TOKEN_DELIMITER && kind <= TOKEN_BRACED_CLOSE) return tokens[at + TOKEN_B]! < at ? NO_CHARACTER : BEFORE_NODE
  if (kind === SOFT_BREAK || kind === HARD_BREAK || kind === NBSP) return LF
  if (kind === ESCAPE) return state.text.charCodeAt(tokens[at + TOKEN_A]!)
  return kind === SMART ? state.text.charCodeAt(tokens[at + TOKEN_START]!) : BEFORE_NODE
}

function writeSmart(state: InlineState, start: number, end: number, kind: number): void {
  writeInlineEvent(state, eventTag(ENTER, SMART, 0), toSource(state, start), kind)
  writeInlineEvent(state, eventTag(EXIT, SMART, 0), toSource(state, end), 0)
}

/** C2-I-111: the dashes of a run of `length` hyphens at `pos`. */
function writeDashes(state: InlineState, pos: number, length: number): void {
  // The rule decides the whole run, and once more for the rest behind a leading em dash: it is not asked per dash.
  const mixed = length % 3 !== 0 && length % 2 !== 0
  if (mixed) {
    state.smartKind = SMART_EM_DASH
    writeSmart(state, pos, pos + 3, SMART_EM_DASH)
    pos += 3
    length -= 3
  }
  const em = length % 3 === 0
  const size = em ? 3 : 2
  state.smartKind = em ? SMART_EM_DASH : SMART_EN_DASH
  for (; length > 0; pos += size, length -= size) writeSmart(state, pos, pos + size, state.smartKind)
}

/**
 * C2-I-115: the arrow at `pos`, the whole run of hyphens or equals signs with `<` before it, `>` after it or both.
 * Returns its end, with its kind in `state.smartKind`; NO_MATCH where the run is no arrow; and, below NO_MATCH, the
 * negated end of a run longer than an arrow, which stays text with its angle brackets.
 */
function arrowEnd(state: InlineState, pos: number, to: number): number {
  const text = state.text
  const left = text.charCodeAt(pos) === LESS
  const start = left ? pos + 1 : pos
  if (start >= to) return NO_MATCH
  const bar = text.charCodeAt(start)
  if (bar !== HYPHEN && bar !== EQUALS) return NO_MATCH
  let end = start + 1
  while (end < to && text.charCodeAt(end) === bar) end++
  const bars = end - start
  if (end < to && text.charCodeAt(end) === GREATER) end++
  else if (!left) return NO_MATCH
  if (bars > ARROW_MAX_BARS) return -end
  const kind = SMART_ARROWS.get(text.slice(pos, end))
  if (kind === undefined) return NO_MATCH
  state.smartKind = kind
  return end
}

function writeArrow(state: InlineState, pos: number, end: number): number {
  flushSpan(state, pos)
  writeSmart(state, pos, end, state.smartKind)
  return end
}

/**
 * C2-I-111: the hyphen run at `pos`, unless it is an arrow (C2-I-115). Returns the offset behind what was
 * written, or the negated end of a single hyphen, which stays as typed.
 */
function hyphens(state: InlineState, pos: number, to: number): number {
  const arrow = arrowEnd(state, pos, to)
  if (arrow < NO_MATCH) return arrow
  if (arrow !== NO_MATCH) return writeArrow(state, pos, arrow)
  const text = state.text
  let end = pos
  while (end < to && text.charCodeAt(end) === HYPHEN) end++
  const length = end - pos
  if (length < 2) return -end
  flushSpan(state, pos)
  writeDashes(state, pos, length)
  return end
}

/** C2-I-115: an equals run is an arrow or text; a run that is no arrow is skipped whole, as the negated end. */
function equalsRun(state: InlineState, pos: number, to: number): number {
  const arrow = arrowEnd(state, pos, to)
  if (arrow < NO_MATCH) return arrow
  if (arrow !== NO_MATCH) return writeArrow(state, pos, arrow)
  let end = pos
  while (end < to && state.text.charCodeAt(end) === EQUALS) end++
  return -end
}

/** C2-I-117: the longest replaced run at `pos`, as an index into SMART_RUNS, or NO_MATCH. */
function runAt(text: string, pos: number, to: number): number {
  for (let index = 0; index < SMART_RUNS.length; index++) {
    const source = SMART_RUNS[index]![0]
    if (pos + source.length <= to && text.startsWith(source, pos)) return index
  }
  return NO_MATCH
}

function flushSpan(state: InlineState, end: number): void {
  if (end > state.textRun) writeInlineEvent(state, eventTag(SPAN, 0, 0), toSource(state, state.textRun), toSource(state, end))
  state.textRun = end
}

/** C2-I-105: the apostrophe is a single quote before an ASCII digit or between two word characters. */
function singleQuoteKind(previous: number, next: number): number {
  if (isAsciiDigit(next) || (isWordCharacter(previous) && isWordCharacter(next))) return SMART_APOSTROPHE
  return quoteOpens(previous, next) ? SMART_LEFT_SINGLE_QUOTE : SMART_RIGHT_SINGLE_QUOTE
}

function quote(state: InlineState, pos: number, from: number, to: number, code: number): number {
  const previous = before(state, pos, from)
  let next = NO_CHARACTER
  if (code === APOSTROPHE || readsNext(previous)) {
    next = pos + 1 < to ? codePointAt(state.text, pos + 1, to) : quoteNeighborAfter(state, to)
  }
  const kind = code === APOSTROPHE ? singleQuoteKind(previous, next)
    : quoteOpens(previous, next) ? SMART_LEFT_DOUBLE_QUOTE : SMART_RIGHT_DOUBLE_QUOTE
  flushSpan(state, pos)
  writeSmart(state, pos, pos + 1, kind)
  state.smartKind = kind
  return pos + 1
}

/**
 * The match at the trigger character at `pos`. Returns the offset behind the match when nodes
 * were written, `pos` when there is none, and a negative offset behind text to skip.
 */
function smartAt(state: InlineState, pos: number, from: number, to: number): number {
  const text = state.text
  const code = text.charCodeAt(pos)
  if (code === QUOTE_MARK || code === APOSTROPHE) return quote(state, pos, from, to, code)
  if (code === HYPHEN) return hyphens(state, pos, to)
  if (code === EQUALS) return equalsRun(state, pos, to)
  // C2-I-115: an arrow at `<` is matched before the sign `<=`.
  const arrow = code === LESS ? arrowEnd(state, pos, to) : NO_MATCH
  if (arrow < NO_MATCH) return arrow
  if (arrow !== NO_MATCH) return writeArrow(state, pos, arrow)
  const run = runAt(text, pos, to)
  if (run === NO_MATCH) return pos
  const [source, kind] = SMART_RUNS[run]!
  const after = pos + source.length
  const next = after < to ? codePointAt(state.text, after, to) : runNeighborAfter(state, to)
  if (inLongerRun(kind, before(state, pos, from), next)) return pos
  flushSpan(state, pos)
  writeSmart(state, pos, pos + source.length, kind)
  state.smartKind = kind
  return pos + source.length
}

/** Sets what the next quote or hyphen run sees before it, after a node was written up to `pos`. */
function afterSmart(state: InlineState, pos: number): void {
  state.previous = SMART_GLYPHS[state.smartKind]!.codePointAt(0)!
  state.textRun = pos
}

/** Writes the text `[from, to)` of the content, with its smart punctuation. */
export function writeText(state: InlineState, from: number, to: number): void {
  if (from >= to) return
  const text = state.text
  state.textRun = from
  // Native search is cheaper than the code-unit walk for a long stretch without smart punctuation.
  if (to - from >= 128 && !SMART_TRIGGER_SEARCH.test(text.slice(from, to))) {
    state.previous = codePointBefore(text, to)
    flushSpan(state, to)
    return
  }
  let start = from
  for (let pos = from; pos < to;) {
    const code = text.charCodeAt(pos)
    if (code >= ASCII || TRIGGERS[code] === 0) {
      pos++
      continue
    }
    const end = smartAt(state, pos, start, to)
    if (end > pos) {
      afterSmart(state, end)
      start = end
    }
    pos = end > pos ? end : Math.max(pos + 1, -end)
  }
  if (to > state.textRun) {
    state.previous = codePointBefore(text, to)
    flushSpan(state, to)
  }
}

/** Sets the typography state as it is at the start of a content, or of the content of a node. */
export function startOfContent(state: InlineState): void {
  state.previous = NO_CHARACTER
}
