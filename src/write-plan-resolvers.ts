// The planned escapes of an inline leaf (C2-W-088 to C2-W-099, C2-W-125): every unit of text is
// looked up by its code in the tables of write-tables.ts, and a unit that can start a construct goes
// to the resolver of its context. A resolver returns bare, an escape, or no decision; a leaf with no
// decision is left to the repair of write.ts.
import {
  AFTER_CODE_MARKS, AFTER_EQUAL, AFTER_IMAGE_SIGIL, ANGLE_OPEN, ATTR_EQUALS, BEFORE_GREATER, BLOCK_BRACED_MARKS,
  BRACED_CLOSER_MARKS, BRACE_CLOSE, BRACE_OPEN, BRACKET_CLOSE, BRACKET_CLOSE_CODE, BRACKET_OPEN, BRACKET_OPEN_CODE, CELL_PIPE,
  CLOSE_BRACE, CODE_MARK, CODE_UNIT, COMMENT_CODE, COMMENT_MARK, COMPARISON_NEIGHBORS, COMPARISON_STARTS, DASH_MARK, DASH_OFFSET,
  DASH_START, DOUBLE_QUOTE, EDITORIAL_CODE, ELLIPSIS_CODE, ELLIPSIS_MARK, EQUAL_CODE, EQUAL_MARK, ESCAPE_CODE, ESCAPE_MARK,
  EXTENSION_MARK, GREATER_CODE, GREATER_MARK, HYPHEN_CODE, IMAGE_CODE, IMAGE_PREFIX, LABEL_MARK, LESS_CODE, MARK, MATH_PREFIX,
  MENTION_MARK, NOTE_PREFIX, OPEN_BRACE, PLUS_CODE, PLUS_MARK, SINGLE_QUOTE, TAG_MARK, TAIL_OPEN, TRADEMARK_FIRST, TRADEMARK_SECOND,
  blocksExtension, isUseUnit,
} from './write-tables.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { ARROW_MAX_BARS, BRACED_MARKS } from './inline-tables.ts'
import { snippetUseEnd } from './snippets.ts'
import { isAsciiPunctuation, isWordCharacter } from './unicode.ts'
import { NO_HOSTS } from './write-inline-pairing.ts'
import { opensAngleAtom } from './write-plan-angle.ts'
import { opensFirst } from './write-plan-block-rules.ts'
import { isFootnoteCaret } from './write-plan-brackets.ts'
import { UNDECIDED } from './write-plan-lines.ts'
import {
  ATOM, CLOSE,
  ESCAPE, inNote, type Leaf,
  OPEN, TEXT,
  undecide
} from './write-plan-model.ts'
import { colonName, NAME, sigilName, UNKNOWN } from './write-plan-sigil.ts'
import { atomStart, LONGEST_BLOCK, startsName, writtenText } from './write-plan.ts'


export const LF = 10
export const SPACE = 32
export const TAB = 9
export const CR = 13
export const BACKSLASH = ESCAPE_CODE

export type Resolver = (leaf: Leaf, at: number, escaped: Uint8Array) => void

export function code(leaf: Leaf, at: number): number {
  return at >= 0 && at < leaf.codes.length ? leaf.codes[at]! : -1
}

export function isSpace(value: number): boolean {
  return value === SPACE || value === TAB || value === LF || value === -1
}

export function isAsciiAlphanumeric(value: number): boolean {
  return (value >= 48 && value <= 57) || (value >= 65 && value <= 90) || (value >= 97 && value <= 122)
}

/** Whether a unit is literal text for the reader: escaped, or the body of an atom. */
export function isLiteral(leaf: Leaf, at: number, escaped: Uint8Array): boolean {
  return escaped[at] !== 0 || leaf.kinds[at - 1] === ESCAPE
}

export function undecidedIf(condition: boolean, leaf: Leaf, why: string): void {
  if (condition) undecide(leaf, why)
}

/** C2-W-099: a run of hyphens of text takes a backslash before every second hyphen. */
export function hyphen(leaf: Leaf, at: number, escaped: Uint8Array): void {
  // C2-W-125 six: the backslash behind a name makes a lone hyphen text; a run behind it is left to the repair.
  if (escaped[at] !== 0 && startsName(leaf, atomStart(leaf, at - 1))) {
    return undecidedIf(code(leaf, at + 1) === HYPHEN_CODE, leaf, 'hyphen run')
  }
  if (code(leaf, at - 1) === HYPHEN_CODE) return undecidedIf(leaf.kinds[at - 1] !== TEXT, leaf, 'hyphen neighbor')
  let end = at
  while (code(leaf, end) === HYPHEN_CODE) {
    if (leaf.kinds[end] !== TEXT || isLiteral(leaf, end, escaped)) return undecide(leaf, 'hyphen run')
    end++
  }
  const before = code(leaf, at - 1)
  const after = code(leaf, end)
  // C2-I-115, C2-I-117: an arrow, a braced mark or `+-` that the run could make with its neighbors.
  // C2-I-057: `-}` closes only while a `{-` is open, so with none before the run it is text.
  const closer = after === BRACE_CLOSE && firstOpen(leaf, HYPHEN_CODE) < at
  if (before === PLUS_CODE) return plusHyphen(leaf, at, end, closer, escaped)
  if (end - at > 1 && (before === BRACE_OPEN || before === LESS_CODE || closer || after === GREATER_CODE)) {
    return undecide(leaf, 'hyphen neighbor')
  }
  for (let unit = at + DASH_OFFSET; unit < end; unit += DASH_START.length) escaped[unit] = 1
}

export function plusHyphen(leaf: Leaf, at: number, end: number, closer: boolean, escaped: Uint8Array): void {
  if (!closer && plusMinus(leaf, at, end)) escaped[at - 1] = 1
  else undecide(leaf, 'hyphen neighbor')
}

/** The first `{` of the leaf before the ASCII mark `value`, or the leaf's length; found once per leaf for every mark. */
export function firstOpen(leaf: Leaf, value: number): number {
  if (leaf.opens === null) {
    const opens = new Int32Array(128).fill(leaf.codes.length)
    for (let at = leaf.codes.length - 2; at >= 0; at--) {
      const mark = leaf.codes[at] === BRACE_OPEN ? leaf.codes[at + 1]! : 128
      if (mark < 128) opens[mark] = at
    }
    leaf.opens = opens
  }
  return leaf.opens[value] ?? leaf.codes.length
}

/**
 * C2-I-117: `+-` of text whose exact run stands alone in its text reads as the plus-minus sign, whose opener takes the
 * backslash. A neighbor of another kind, or a brace that may make the `+` a mark, is left to the repair.
 */
export function plusMinus(leaf: Leaf, at: number, end: number): boolean {
  if (end - at !== 1 || leaf.kinds[at - 1] !== TEXT || code(leaf, end) === PLUS_CODE) return false
  const outer = code(leaf, at - 2)
  return outer < 0 || (leaf.kinds[at - 2] === TEXT && outer !== PLUS_CODE && outer !== HYPHEN_CODE && outer !== BRACE_OPEN)
}

/** C2-W-095: a straight quote of text would read as a smart quote. */
export function quote(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped)) return
  escaped[at] = 1
}

export function dots(leaf: Leaf, at: number): void {
  undecidedIf(code(leaf, at + 1) === ELLIPSIS_CODE && code(leaf, at + 2) === ELLIPSIS_CODE, leaf, 'dot run')
}

/** C2-I-026: a braced comment counts as nothing for the sigil boundary, so the character before it decides. */
export function behindBracedComment(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at - 1]
  return leaf.kinds[at - 1] === ATOM && owner?.type === 'comment' && owner.form === 'braced'
}

/** C2-I-090: a name of a mention or a tag after a boundary. */
/** The code point that ends at unit `at`, or -1 for a broken surrogate pair. */
export function codePointBefore(leaf: Leaf, at: number): number {
  const low = code(leaf, at)
  if (low < 0xd800 || low >= 0xe000) return low
  const high = code(leaf, at - 1)
  if (low < 0xdc00 || high < 0xd800 || high >= 0xdc00) return -2
  return (high - 0xd800) * 0x400 + low - 0xdc00 + 0x10000
}

export function sigil(leaf: Leaf, at: number, escaped: Uint8Array): void {
  const before = codePointBefore(leaf, at - 1)
  if (before === -2 || behindBracedComment(leaf, at)) return undecide(leaf, 'sigil')
  if (before >= 0 && isWordCharacter(before)) return
  // C2-I-063: `@}` closes nothing, and `#}` closes an editorial comment only behind its opener `{#` of text, which
  // brace() leaves to the repair, so a sigil before `}` is text, behind a node too.
  const name = sigilName(leaf, at)
  if (name === UNKNOWN) undecide(leaf, 'sigil')
  else if (name === NAME) escaped[at] = 1
}

/** C2-I-093, C2-I-094: a symbol or an inline extension. */
export function extensionAfterColon(leaf: Leaf, at: number): boolean {
  let next = at + 1
  for (;;) {
    const comment = leaf.owners[next]
    if (leaf.kinds[next] !== ATOM || comment?.type !== 'comment' || comment.form !== 'braced') break
    while (leaf.owners[next] === comment) next++
  }
  return leaf.kinds[next] === OPEN && leaf.owners[next]?.type === 'inline_extension'
}

export function colon(leaf: Leaf, at: number, escaped: Uint8Array): void {
  const before = codePointBefore(leaf, at - 1)
  if (before === -2 || behindBracedComment(leaf, at)) return undecide(leaf, 'symbol')
  if (extensionAfterColon(leaf, at)) {
    escaped[at] = 1
    return
  }
  if (before >= 0 && isWordCharacter(before)) return
  const name = colonName(leaf, at, !blocksExtension(before) || escaped[at - 1] === 1)
  if (name === UNKNOWN) undecide(leaf, 'symbol')
  else if (name === NAME) escaped[at] = 1
}

export function nextIs(leaf: Leaf, at: number, chars: string): boolean {
  const next = code(leaf, at + 1)
  return next >= 0 && chars.includes(String.fromCharCode(next))
}

export const NO_REFERENCE = 0
export const REFERENCE = 1
export const UNREAD = 2

/**
 * C2-I-094, C2-I-074, C2-I-089: a `[` behind a text `:name` opens an inline extension and behind a text `!` an image,
 * which the repair decides; behind a bare `^` it opens an inline footnote, which write-plan-brackets.ts pairs. -1 where
 * none of them opens.
 */
export function openedBefore(leaf: Leaf, at: number, escaped: Uint8Array): number {
  if (leaf.extensions.has(at)) return UNREAD
  if (leaf.kinds[at - 1] !== TEXT) return -1
  const before = code(leaf, at - 1)
  if (before === IMAGE_CODE) return UNREAD
  return isFootnoteCaret(leaf, at - 1, escaped) ? NO_REFERENCE : -1
}

/**
 * C2-I-087, C2-I-079: whether the text `[^` at `at` opens a footnote reference: its label runs to the next `]` that no
 * backslash escapes and holds more than blanks. A label that holds a node or a `%` is left to the repair (C2-I-077).
 */
export function footnoteReading(leaf: Leaf, at: number, escaped: Uint8Array): number {
  // With no `]` behind it the bracket opens nothing, behind a sigil or not.
  if (leaf.lastBracket <= at + 2) return NO_REFERENCE
  const opened = openedBefore(leaf, at, escaped)
  if (opened >= 0) return opened
  return readFootnoteLabel(leaf, at)
}

export function readFootnoteLabel(leaf: Leaf, at: number): number {
  let blank = true
  for (let unit = at + 2; unit < leaf.codes.length; unit++) {
    const value = leaf.codes[unit]!
    if (lineCommentAt(leaf, unit)) return NO_REFERENCE
    if ((leaf.kinds[unit] !== TEXT && leaf.kinds[unit] !== ESCAPE) || value === COMMENT_CODE) return UNREAD
    if (value === BRACKET_CLOSE_CODE && leaf.kinds[unit - 1] !== ESCAPE) return blank ? NO_REFERENCE : REFERENCE
    if (value !== 32 && value !== 9 && value !== LF) blank = false
  }
  return NO_REFERENCE
}

export function lineCommentAt(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at]
  return owner?.type === 'comment' && owner.form === 'line'
}

/** Whether the plan decided the text `[` at `at` before a caret: escaped as a footnote reference, or bare as none. */
export function footnotePlanned(leaf: Leaf, at: number, escaped: Uint8Array): boolean {
  // A backslash the writer placed may be needless; the repair removes it (C2-W-088).
  if (leaf.kinds[at] !== TEXT || leaf.kinds[at - 1] === ESCAPE) return false
  return escaped[at] !== 0 || footnoteReading(leaf, at, escaped) === NO_REFERENCE
}

/**
 * C2-W-094: an opening bracket before `^` opens a footnote reference (C2-I-087), whose `[` takes the backslash; pairs
 * are checked in write-plan-brackets.ts.
 */
export function bracket(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped) || !nextIs(leaf, at, LABEL_MARK) || inNote(leaf, at)) return
  const reading = leaf.kinds[at + 1] === TEXT ? footnoteReading(leaf, at, escaped) : UNREAD
  if (reading === UNREAD) undecide(leaf, 'footnote bracket')
  else if (reading === REFERENCE) escaped[at] = 1
}

// C2-I-036: the hosts of an attribute block; a node of any other type behind a block is left to the repair.
export const HOSTS: ReadonlySet<string> = new Set([
  'span', 'link', 'image', 'autolink', 'code', 'literal_inline', 'math', 'footnote_ref', 'inline_footnote', 'symbol',
  'inline_extension', 'emphasis', 'strong', 'delete', 'insert', 'highlight', 'superscript', 'subscript', 'critic_comment',
])

export function isHost(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at - 1]
  return owner !== undefined && HOSTS.has(owner.type)
}

export function behindHost(leaf: Leaf, at: number): boolean {
  const kind = leaf.kinds[at - 1]
  if (kind === CLOSE) return true
  return kind === ATOM && !NO_HOSTS.has(leaf.owners[at - 1]!.type)
}

/** C2-I-021: only behind a plain code span is `{=` a raw marker; anywhere else it is a braced opener. */
export function behindCode(leaf: Leaf, at: number): boolean {
  return leaf.kinds[at - 1] === ATOM && leaf.owners[at - 1]?.type === 'code'
}

/** C2-I-028: whether a `}` follows the brace at `at` on its line; a CR is read past, so a `}` behind it counts. */
export function closesOnLine(leaf: Leaf, at: number): boolean {
  if (at < leaf.braceFailEnd) return false
  let end = at + 1
  while (end < leaf.codes.length && leaf.codes[end] !== 10 && leaf.codes[end] !== BRACE_CLOSE) end++
  if (leaf.codes[end] === BRACE_CLOSE) return true
  leaf.braceFailEnd = end
  return false
}

export const ESCAPED = 1

/**
 * C2-I-028, C2-I-043: how a text brace behind a host reads, by the reader's grammar on the read text up to the line
 * end. A block that forms takes the backslash on its brace (C2-W-090); a brace that forms none is text. A node, an
 * escape or a comment brace inside the text leaves it to the repair, and so does `{=`, which behind a code span may
 * be a raw marker (C2-I-021).
 */
export function hostBlock(leaf: Leaf, at: number, escaped: Uint8Array): number {
  // C2-I-043: a valid block comes before a comment, so `{%` and `{#` are read as a block first.
  if (nextIs(leaf, at, ATTR_EQUALS)) return UNDECIDED
  let end = at
  const codes = leaf.codes
  while (end < codes.length && end - at < LONGEST_BLOCK && codes[end] !== LF && leaf.kinds[end] === TEXT && escaped[end] === 0) end++
  if (end - at >= LONGEST_BLOCK) return UNDECIDED
  const text = writtenText(leaf, at, end, escaped)
  if (readAttributeBlock(text, 0, text.length, emptyMemo(), null) >= 0) return isHost(leaf, at) ? ESCAPED : UNDECIDED
  return end === leaf.codes.length || leaf.codes[end] === LF ? 0 : UNDECIDED
}

/** C2-W-096: a brace that opens a comment or an attribute block; a braced opener is paired in write-plan-pairs.ts. */
export function brace(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped)) return
  if (opensSnippetUse(leaf, at, escaped)) return void (escaped[at] = 1)
  // C2-I-028: behind a host the brace may open its attribute block; a braced opener is no attribute block.
  if (behindHost(leaf, at) && !nextIs(leaf, at, behindCode(leaf, at) ? AFTER_CODE_MARKS : BLOCK_BRACED_MARKS) &&
    closesOnLine(leaf, at)) {
    const reading = hostBlock(leaf, at, escaped)
    if (reading === UNDECIDED) return undecide(leaf, 'attribute block')
    if (reading === ESCAPED) return void (escaped[at] = 1)
  }
  // C2-I-025, C2-I-043: `{%` and `{#` open a comment only where a `%}` or a `#}` follows in the content, behind the
  // mark of the opener and, for `{#`, one character more.
  const next = code(leaf, at + 1)
  undecidedIf((next === COMMENT_CODE || next === EDITORIAL_CODE) &&
    lastClose(leaf, next) >= at + (next === EDITORIAL_CODE ? 4 : 3), leaf, 'brace')
  // C2-W-096: the source of an atom may start a braced mark that the pairs of text do not see.
  // C2-I-060: with no closer of that mark later in the leaf, the opener is text and the atom keeps its source.
  const opens = leaf.kinds[at + 1] === ATOM && nextIs(leaf, at, BRACED_CLOSER_MARKS)
  undecidedIf(opens && lastClose(leaf, code(leaf, at + 1)) > at, leaf, 'brace')
}

/** C2-I-128: text that reads as a snippet use from `at`, every unit of it bare text; its first `{` takes the backslash. */
export function opensSnippetUse(leaf: Leaf, at: number, escaped: Uint8Array): boolean {
  if (code(leaf, at + 1) !== BRACE_OPEN) return false
  // The scan stops at the first unit no use holds, so a run of braces costs one step each.
  let end = at + 2
  while (end < leaf.codes.length && isUseUnit(leaf.codes[end]!)) end++
  if (code(leaf, end) !== BRACE_CLOSE || code(leaf, end + 1) !== BRACE_CLOSE) return false
  for (let unit = at; unit <= end + 1; unit++) if (leaf.kinds[unit] !== TEXT || escaped[unit] === 1) return false
  const text = String.fromCharCode(...leaf.codes.slice(at, end + 2))
  return snippetUseEnd(text, 0, text.length) === text.length
}

/** The last `}` of the leaf behind the ASCII mark `value`, or -1; found once per leaf for every mark. */
export function lastClose(leaf: Leaf, value: number): number {
  if (leaf.closes === null) {
    const closes = new Int32Array(128).fill(-1)
    for (let at = leaf.codes.length - 1; at > 0; at--) {
      const mark = leaf.codes[at] === BRACE_CLOSE ? leaf.codes[at - 1]! : 128
      if (mark < 128 && closes[mark]! < 0) closes[mark] = at
    }
    leaf.closes = closes
  }
  return value < 128 ? (leaf.closes[value] ?? -1) : -1
}

/** A closing brace behind an atom whose source ends in a braced mark. */
export function closingBrace(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped) || leaf.kinds[at - 1] !== ATOM) return
  const before = code(leaf, at - 1)
  // C2-I-060: with no opener of that mark earlier in the leaf, the closer is text.
  const marked = before >= 0 && BRACED_CLOSER_MARKS.includes(String.fromCharCode(before))
  undecidedIf(marked && firstOpen(leaf, before) < at - 1, leaf, 'brace')
}

/** Whether the bare text before `at` is one of `chars`, so that a run that starts there may take `at` in. */
export function runBefore(leaf: Leaf, at: number, escaped: Uint8Array, chars: string): boolean {
  const before = code(leaf, at - 1)
  return before >= 0 && leaf.kinds[at - 1] === TEXT && !isLiteral(leaf, at - 1, escaped) && chars.includes(String.fromCharCode(before))
}

/** C2-I-115: a `=` behind a bare `=` is in that run; where `>` or `<` is near, the run may be an arrow, so the repair decides. */
export function takenFromEquals(leaf: Leaf, at: number, escaped: Uint8Array): boolean {
  if (code(leaf, at) !== EQUAL_CODE || !runBefore(leaf, at, escaped, EQUAL_MARK)) return false
  return code(leaf, at + 1) === GREATER_CODE || code(leaf, at - 2) === LESS_CODE
}

/**
 * C2-I-117: a comparison sign at `at` whose neighbor is `<`, `>`, `=` or `!` stays text, unless a match ends at that
 * neighbor, which the plan does not know; the repair decides it.
 */
export function comparisonNeighbor(leaf: Leaf, at: number): boolean {
  return COMPARISON_NEIGHBORS.includes(String.fromCharCode(code(leaf, at - 1))) ||
    COMPARISON_NEIGHBORS.includes(String.fromCharCode(code(leaf, at + 2)))
}

/**
 * C2-I-115, C2-I-117: a replaced run that starts at the text sign `at` (the sign and one of `seconds`, and `==>`)
 * takes the backslash on the sign; `=>` is no replaced run. A sign that a run from the character before may take in,
 * one of `inside`, is left to the repair, and so is a run that reaches into a node. A mark before a closing brace is
 * paired in write-plan-pairs.ts.
 */
export function signRun(seconds: string, inside: string, comparison = false): Resolver {
  return (leaf, at, escaped) => {
    if (isLiteral(leaf, at, escaped) || !nextIs(leaf, at, seconds)) return
    const why = `mark ${String.fromCharCode(code(leaf, at))}`
    if (comparison && comparisonNeighbor(leaf, at)) return undecide(leaf, why)
    const taken = runBefore(leaf, at, escaped, inside) || takenFromEquals(leaf, at, escaped)
    if (taken || leaf.kinds[at + 1] !== TEXT) return undecide(leaf, why)
    if (code(leaf, at) !== EQUAL_CODE) {
      escaped[at] = 1
      return
    }
    if (code(leaf, at + 1) === EQUAL_CODE && code(leaf, at + 2) === GREATER_CODE) {
      if (leaf.kinds[at + 2] === TEXT) escaped[at] = 1
      else undecide(leaf, why)
    }
  }
}

/** Whether the atom unit `at` continues the atom before it; two atoms in a row are two nodes. */
export function continuesAtom(leaf: Leaf, at: number): boolean {
  return leaf.kinds[at - 1] === ATOM && leaf.owners[at - 1] === leaf.owners[at]
}

/** Whether the unit `at` is an opening bracket of the tree: a mark, or the start of an atom. */
export function treeBracket(leaf: Leaf, at: number): boolean {
  const kind = leaf.kinds[at]
  return leaf.codes[at] === BRACKET_OPEN_CODE && (kind === OPEN || (kind === ATOM && !continuesAtom(leaf, at)))
}

export function opensLink(leaf: Leaf, at: number): boolean {
  return treeBracket(leaf, at) && leaf.owners[at]?.type === 'link'
}

/** Whether the unit `at` starts a code span of the tree. */
export function opensCode(leaf: Leaf, at: number): boolean {
  return leaf.kinds[at] === ATOM && !continuesAtom(leaf, at) && leaf.owners[at]?.type === 'code'
}

/**
 * C2-W-090: a sigil glued to a bracket or a backtick of a construct of the tree takes the backslash, as the image
 * sigil before a link and the math sigil before a code span. Before a text bracket, the pair decides
 * (write-plan-brackets.ts); before the other characters of `rest`, the leaf is left to the repair.
 */
export function gluedSigil(leaf: Leaf, at: number, escaped: Uint8Array, opens: (leaf: Leaf, at: number) => boolean, rest: string): void {
  if (isLiteral(leaf, at, escaped)) return
  if (opens(leaf, at + 1)) {
    // C2-W-091: bare, the construct does not form, and a delimiter before it may pair into its source first.
    if (leaf.textMark) return undecide(leaf, 'sigil order')
    escaped[at] = 1
    return
  }
  if (plannedTick(leaf, at + 1)) return
  undecidedIf(nextIs(leaf, at, rest), leaf, `sigil ${String.fromCharCode(code(leaf, at))}`)
}

/**
 * A backtick of text whose run the tick plan writes escaped, or bare where no later run closes it: either way no span
 * opens there, so a sigil glued to it opens none either.
 */
export function plannedTick(leaf: Leaf, at: number): boolean {
  if (code(leaf, at) !== CODE_UNIT || leaf.kinds[at] !== TEXT || leaf.kinds[at - 1] === ESCAPE) return false
  leaf.ticks ??= tickPlan(leaf)
  return leaf.ticks[at] === TICK_BARE || leaf.ticks[at] === TICK_ESCAPED
}

/**
 * C2-I-055: behind a bare `{` of text the caret makes a braced opener, which write-plan-pairs.ts pairs, and no
 * footnote sigil; behind `[` it makes a footnote reference where a `]` follows (C2-I-087).
 */
export function caret(leaf: Leaf, at: number, escaped: Uint8Array): void {
  const before = code(leaf, at - 1)
  const textBefore = leaf.kinds[at - 1] === TEXT
  if (before === BRACE_OPEN && textBefore && !isLiteral(leaf, at - 1, escaped)) return
  // C2-I-089: inside a note a caret pair opens nothing. Glued to the bracket of a node, as a link, the bare pair can
  // keep the note from closing where the tree has it, so the repair decides it.
  if (inNote(leaf, at)) return undecidedIf(nextIs(leaf, at, BRACKET_OPEN) && leaf.kinds[at + 1] !== TEXT, leaf, 'note caret pair')
  if ((before === BRACE_OPEN && !textBefore) ||
    (before === BRACKET_OPEN_CODE && leaf.lastBracket > at && !footnotePlanned(leaf, at - 1, escaped))) {
    return undecide(leaf, 'footnote bracket')
  }
  gluedSigil(leaf, at, escaped, treeBracket, '')
}

/** C2-I-073, C2-I-096, C2-I-117: an autolink, a cross-reference or an arrow or comparison that opens at `<`. */
export function angle(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped)) return
  const next = code(leaf, at + 1)
  if (next === EQUAL_CODE && leaf.kinds[at + 1] !== TEXT) return undecide(leaf, 'angle')
  const run = next === EQUAL_CODE ? equalsRunAfter(leaf, at) : 0
  // C2-I-115, C2-I-117: an arrow or the sign `<=` takes the backslash on `<`; a longer run of `=` is text, and so is
  // `<=` beside another sign, `<=>` included.
  if (run > 0 && run <= ARROW_MAX_BARS) {
    if (run === 1 && comparisonNeighbor(leaf, at)) return undecide(leaf, 'angle')
    escaped[at] = 1
    return
  }
  // C2-I-115: `<--` is left to the hyphen run; `<-` alone stays as typed.
  if (opensAngleAtom(leaf, at)) escaped[at] = 1
}

/** The length of the run of text `=` behind `at`. */
function equalsRunAfter(leaf: Leaf, at: number): number {
  let end = at + 1
  while (code(leaf, end) === EQUAL_CODE && leaf.kinds[end] === TEXT) end++
  return end - at - 1
}

/** C2-B-133: `%%` at the start of a line or after whitespace opens a line comment; its first `%` takes the backslash. */
export function percent(leaf: Leaf, at: number, escaped: Uint8Array): void {
  // C2-I-025: `%}` closes only a braced comment of text, whose `{%` the brace resolver leaves to the repair.
  // C2-I-023: a line comment starts only on a line of content, which a title is not.
  if (leaf.inTitle || isLiteral(leaf, at, escaped) || !nextIs(leaf, at, COMMENT_MARK)) return
  const before = code(leaf, at - 1)
  if (before === COMMENT_CODE || before === BRACE_OPEN) return undecidedIf(!percentBehindText(leaf, at, before, escaped), leaf, 'mark %')
  // C2-B-135: in the body of a line block `%%` is text.
  if (isSpace(before) && !leaf.inLine) escaped[at] = 1
}

/** C2-I-055: a bare `{` of text before the mark of a node reads as a braced opener with it, so it takes the backslash. */
export function bracesBeforeMarks(leaf: Leaf, escaped: Uint8Array): void {
  for (let at = leaf.codes.indexOf(BRACE_OPEN); at >= 0; at = leaf.codes.indexOf(BRACE_OPEN, at + 1)) {
    const next = leaf.kinds[at + 1]
    if (leaf.kinds[at] !== TEXT || isLiteral(leaf, at, escaped) || (next !== OPEN && next !== CLOSE)) continue
    if (BRACED_MARKS.includes(String.fromCharCode(leaf.codes[at + 1]!))) escaped[at] = 1
  }
}

/**
 * C2-B-133: behind a `%` of text, or behind a `{` that opens no braced comment (C2-I-025), `%%` stands after no
 * whitespace and is text.
 */
export function percentBehindText(leaf: Leaf, at: number, before: number, escaped: Uint8Array): boolean {
  if (leaf.kinds[at - 1] !== TEXT) return false
  return before === COMMENT_CODE || isLiteral(leaf, at - 1, escaped) || lastClose(leaf, COMMENT_CODE) < at + 2
}

/** C2-I-069, C2-I-072: a `(` glued to a shortcut reference takes its brackets for a link tail, closed or not. */
export function parenthesis(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (behindShortcut(leaf, at)) escaped[at] = 1
  else undecidedIf(nextIs(leaf, at, TRADEMARK_FIRST) && code(leaf, at + 2) === TRADEMARK_SECOND, leaf, 'trademark')
}

export function behindShortcut(leaf: Leaf, at: number): boolean {
  const owner = leaf.owners[at - 1]
  return code(leaf, at - 1) === BRACKET_CLOSE_CODE && leaf.kinds[at - 1] !== TEXT &&
    (owner?.type === 'link' || owner?.type === 'image') && owner.refForm === 'shortcut'
}

export const RESOLVERS: Readonly<Record<string, Resolver>> = {
  [IMAGE_PREFIX]: (leaf, at, escaped) => {
    if (nextIs(leaf, at, EQUAL_MARK) && ((leaf.kinds[at - 1] !== TEXT && at > 0) || comparisonNeighbor(leaf, at))) undecide(leaf, 'sigil !')
    else if (nextIs(leaf, at, EQUAL_MARK) && leaf.kinds[at + 1] === TEXT && !isLiteral(leaf, at, escaped)) escaped[at] = 1
    else if (treeBracket(leaf, at + 1) && !opensLink(leaf, at + 1)) undecide(leaf, 'sigil !')
    else gluedSigil(leaf, at, escaped, (l, unit) => opensLink(l, unit) || opensCode(l, unit), AFTER_IMAGE_SIGIL)
  },
  [DOUBLE_QUOTE]: quote,
  [TAG_MARK]: (leaf, at, escaped) => { if (!isLiteral(leaf, at, escaped)) sigil(leaf, at, escaped) },
  [MATH_PREFIX]: (leaf, at, escaped) => gluedSigil(leaf, at, escaped, opensCode, MATH_PREFIX),
  [COMMENT_MARK]: percent,
  [SINGLE_QUOTE]: quote,
  [TAIL_OPEN]: parenthesis,
  [MARK.strong]: () => undefined,
  [PLUS_MARK]: signRun(DASH_MARK, ''),
  [MARK.subscript]: () => undefined,
  [DASH_MARK]: hyphen,
  [ELLIPSIS_MARK]: (leaf, at, escaped) => { if (!isLiteral(leaf, at, escaped)) dots(leaf, at) },
  [MARK.emphasis]: () => undefined,
  [EXTENSION_MARK]: (leaf, at, escaped) => { if (!isLiteral(leaf, at, escaped)) colon(leaf, at, escaped) },
  [ANGLE_OPEN]: angle,
  [EQUAL_MARK]: signRun(AFTER_EQUAL, COMPARISON_STARTS),
  [GREATER_MARK]: signRun(EQUAL_MARK, BEFORE_GREATER, true),
  [MENTION_MARK]: (leaf, at, escaped) => { if (!isLiteral(leaf, at, escaped)) sigil(leaf, at, escaped) },
  [BRACKET_OPEN]: bracket,
  // C2-W-097: a backslash the writer leaves single before punctuation stands in what it takes for a quoted brace
  // value (C2-I-033); an escape of the plan may have undone that quote.
  [ESCAPE_MARK]: (leaf, at) => {
    const next = code(leaf, at + 1)
    undecidedIf(leaf.kinds[at - 1] !== ESCAPE && (next === 32 || isAsciiPunctuation(next)), leaf, 'backslash')
  },
  [BRACKET_CLOSE]: () => undefined,
  [NOTE_PREFIX]: caret,
  [MARK.underline]: () => undefined,
  [CODE_MARK]: backtick,
  [OPEN_BRACE]: brace,
  [CELL_PIPE]: () => undefined,
  [CLOSE_BRACE]: closingBrace,
  [MARK.strike]: () => undefined,
}

export const TICK_BARE = 1
export const TICK_ESCAPED = 2
export const TICK_UNDECIDED = 3

/**
 * C2-I-015, C2-I-017: a run opens only where a run of its length stands later in the content, and that search is
 * lexical, so an escaped backtick closes too. From the end, a run of text that a later run would close takes a
 * backslash before its first backtick, then before the next while the rest is closed too (C2-W-088), and leaves
 * lone backticks and one run of the rest behind it. A run glued to an atom or to an escape of the writer is left
 * to the repair.
 */
export function tickPlan(leaf: Leaf): Uint8Array {
  const codes = leaf.codes
  const ticks = new Uint8Array(codes.length)
  const later = new Set<number>()
  let end = codes.length
  while (end > 0) {
    if (codes[end - 1] !== CODE_UNIT) {
      // C2-B-138: no code span reaches across a comment-only line, so the runs behind it close none before it.
      if (startsCommentLine(leaf, end - 1)) later.clear()
      end--
      continue
    }
    let start = end - 1
    while (start > 0 && codes[start - 1] === CODE_UNIT) start--
    tickRun(leaf, ticks, start, end, later)
    end = start
  }
  return ticks
}

/** Whether the unit `at` starts the comment of a comment-only line: a line comment of the tree behind a line feed. */
export function startsCommentLine(leaf: Leaf, at: number): boolean {
  if (leaf.kinds[at] === TEXT || leaf.owners[at]?.type !== 'comment' || leaf.codes[at] !== COMMENT_CODE) return false
  if (leaf.owners[at - 1] === leaf.owners[at]) return false
  let before = at - 1
  while (leaf.codes[before] === 32 || leaf.codes[before] === 9) before--
  return before < 0 || leaf.codes[before] === LF
}

export function tickRun(leaf: Leaf, ticks: Uint8Array, start: number, end: number, later: Set<number>): void {
  const length = end - start
  let text = 0
  for (let at = start; at < end; at++) if (leaf.kinds[at] === TEXT) text++
  if (text === 0 || text < length || leaf.kinds[start - 1] === ESCAPE) {
    if (text > 0) ticks.fill(TICK_UNDECIDED, start, end)
    later.add(length)
    return
  }
  let escapes = 0
  while (escapes < length && later.has(length - escapes)) escapes++
  ticks.fill(TICK_ESCAPED, start, start + escapes)
  ticks.fill(TICK_BARE, start + escapes, end)
  if (escapes > 1) later.add(1)
  later.add(escapes === 0 ? length : length - escapes + 1)
}

export function backtick(leaf: Leaf, at: number, escaped: Uint8Array): void {
  if (isLiteral(leaf, at, escaped)) return
  // C2-B-169: in a cell the run is read against the pipes of its row, so a later cell can close it.
  if (leaf.inCell) return undecide(leaf, 'backtick in a cell')
  leaf.ticks ??= tickPlan(leaf)
  const decision = leaf.ticks[at]
  if (decision === TICK_BARE) return
  // C2-W-091: bare, the run would pair with a later code span of the tree and shift it, and the procedure escapes
  // what that shift uncovers first. Behind a delimiter of text, the construct that delimiter opens bare may come first.
  if (decision === TICK_UNDECIDED) undecide(leaf, 'backtick glued')
  else if (leaf.lastAtomTick > at && !opensFirst(leaf, at)) undecide(leaf, 'backtick before a code span')
  else if (leaf.textMark) undecide(leaf, 'backtick in a mark')
  else escaped[at] = 1
}
