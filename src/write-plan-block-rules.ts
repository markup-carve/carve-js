// The planned escapes of an inline leaf (C2-W-088 to C2-W-099, C2-W-125): every unit of text is
// looked up by its code in the tables of write-tables.ts, and a unit that can start a construct goes
// to the resolver of its context. A resolver returns bare, an escape, or no decision; a leaf with no
// decision is left to the repair of write.ts.
import {
  BLOCK_BRACED_MARKS, BRACE_CLOSE, BRACE_OPEN, BRACKET_CLOSE_CODE, BRACKET_OPEN_CODE, LINE_TRIGGERS, ORDERED_DELIMITERS,
} from './write-tables.ts'
import { type LeafPlace, lineEscape, UNDECIDED } from './write-plan-lines.ts'
import {
  type Leaf,
  TEXT,
  undecide
} from './write-plan-model.ts'
import { code, isAsciiAlphanumeric, isSpace, LF, nextIs, SPACE, TAB, undecidedIf } from './write-plan-resolvers.ts'
import { LINE_START } from './write-plan.ts'


/**
 * C2-W-088, C2-W-091: bare, the text backtick at `at` pairs with a later run and shifts what lies behind it. Where
 * nothing before it can open a construct, no mark of the tree is open and no sigil is glued to it, the code span it
 * opens is the leftmost construct the tree does not hold, so the procedure escapes it first, as the plan does.
 */
export function opensFirst(leaf: Leaf, at: number): boolean {
  const before = code(leaf, at - 1)
  return leaf.openDepth === 0 && before !== 33 && before !== 36
}

/** The run of `value` at `at` and its length. */
export function runLength(leaf: Leaf, at: number, value: number): number {
  let end = at
  while (code(leaf, end) === value) end++
  return end - at
}

/** C2-W-092: whether the content line that starts at `at` can read as a block opener. */
export function opensBlock(leaf: Leaf, at: number): boolean {
  const first = code(leaf, at)
  if (first === SPACE || first === TAB) return true
  if (first < 0 || first >= 128) return false
  if (isAsciiAlphanumeric(first)) return orderedMarker(leaf, at)
  if (first === 46) return isSpace(code(leaf, at + 1))
  if (LINE_TRIGGERS[first] === 0) return false
  return lineOpener(leaf, at, first)
}

/** C2-B-036: a number, a letter or a numeral before `.` or `)` and a space. */
export function orderedMarker(leaf: Leaf, at: number): boolean {
  let end = at
  while (end - at < 10 && isAsciiAlphanumeric(code(leaf, end))) end++
  const after = code(leaf, end)
  return after >= 0 && ORDERED_DELIMITERS.includes(String.fromCharCode(after)) && isSpace(code(leaf, end + 1))
}

export function lineEndsWith(leaf: Leaf, at: number, value: number): boolean {
  let end = at
  while (end < leaf.codes.length && leaf.codes[end] !== LF) end++
  while (end > at && (code(leaf, end - 1) === SPACE || code(leaf, end - 1) === TAB)) end--
  return code(leaf, end - 1) === value
}

export function lineOpener(leaf: Leaf, at: number, first: number): boolean {
  const next = code(leaf, at + 1)
  switch (first) {
    case 35:
    case 61: return isSpace(code(leaf, at + runLength(leaf, at, first)))
    case 62:
    case 94: return isSpace(next)
    case 42: return isSpace(next) || next === 42 || next === BRACKET_OPEN_CODE
    case 58: return isSpace(next) || next === 58
    case 96: return next === 96
    case 37: return next === 37
    // C2-B-090: a braced opener is no attribute block, so it opens no attribute line.
    case BRACE_OPEN: return !nextIs(leaf, at, BLOCK_BRACED_MARKS) && lineEndsWith(leaf, at, BRACE_CLOSE)
    case BRACKET_OPEN_CODE: return definitionShape(leaf, at)
    default: return true
  }
}

/** C2-B-081: a label and a colon at the start of a line. */
export function definitionShape(leaf: Leaf, at: number): boolean {
  for (let unit = at; unit < leaf.codes.length && leaf.codes[unit] !== LF; unit++) {
    if (leaf.codes[unit] === BRACKET_CLOSE_CODE && code(leaf, unit + 1) === 58) return true
  }
  return false
}

/**
 * C2-B-123, C2-B-125: a line of a line block opens nothing but its closer and a comment block; the
 * spaces that lead it are content (C2-B-130). A tab meets the strip of C2-B-027, and a line of spaces alone is the
 * blank line between two stanzas (C2-B-131): those the plan leaves.
 */
export function mayCloseLineBlock(leaf: Leaf): boolean {
  let at = 0
  while (code(leaf, at) === SPACE) at++
  const first = code(leaf, at)
  if (first < 0 || first === LF || first === TAB) return true
  return lineBlockFence(leaf, at)
}

/** A comment block opener or a bare colon run at `at`, behind the spaces that lead a line of a line block. */
export function lineBlockFence(leaf: Leaf, at: number): boolean {
  const first = code(leaf, at)
  if (first === 37 && code(leaf, at + 1) === 37 && code(leaf, at + 2) === 37) return true
  if (first !== 58) return false
  const end = runLength(leaf, at, 58) + at
  let rest = end
  while (code(leaf, rest) === SPACE || code(leaf, rest) === TAB) rest++
  return end - at >= 3 && (code(leaf, rest) < 0 || code(leaf, rest) === LF)
}

/** The first unit of a fence of text behind leading spaces, which a backslash keeps a line of text (C2-I-010); else -1. */
export function lineBlockFenceEscape(leaf: Leaf): number {
  let at = 0
  while (code(leaf, at) === SPACE && leaf.kinds[at] === TEXT) at++
  return at > 0 && leaf.kinds[at] === TEXT && lineBlockFence(leaf, at) ? at : -1
}

/** C2-W-146: a line of a line block that starts with a caret and a space is text that `unattached-caption` reports. */
export function caretLine(leaf: Leaf): boolean {
  if (code(leaf, 0) !== 94 || leaf.kinds[0] !== TEXT || code(leaf, 1) !== SPACE) return false
  let at = 2
  while (code(leaf, at) === SPACE || code(leaf, at) === TAB) at++
  return at < leaf.codes.length && code(leaf, at) !== LF
}

/** C2-W-092: the line starts of a paragraph by the rules of write-plan-lines.ts; of any other leaf, none may open a block. */
export function checkLines(leaf: Leaf, start: number, place: LeafPlace | undefined, escaped: Uint8Array): void {
  const rules = lineRules(start, place)
  const line = place?.line === true && start === LINE_START
  let above = false
  for (let at = -1; at < leaf.codes.length && leaf.undecided === null; at++) {
    leaf.cursor = Math.max(at, 0)
    if (at < 0 ? start !== LINE_START : leaf.codes[at] !== LF || leaf.kinds[at] === TEXT) continue
    if (line && at < 0) checkLineBlockLine(leaf, escaped)
    else if (rules === null) undecidedIf(opensBlock(leaf, at + 1), leaf, 'line start')
    else above = checkLine(leaf, at, rules, escaped, above)
  }
}

/** The start of a line of a line block: a fence behind its leading spaces takes the backslash on its first mark. */
export function checkLineBlockLine(leaf: Leaf, escaped: Uint8Array): void {
  const fence = lineBlockFenceEscape(leaf)
  if (fence > 0) escaped[fence] = 1
  else undecidedIf(mayCloseLineBlock(leaf), leaf, 'line start')
  if (caretLine(leaf)) escaped[0] = 1
}

/** The place whose line rules a leaf follows: a paragraph from its first line, a term on its later lines (C2-B-069). */
export function lineRules(start: number, place: LeafPlace | undefined): LeafPlace | null {
  if (place === undefined) return null
  return (place.paragraph && start === LINE_START) || place.term ? place : null
}

/** Whether the line took an escape. `above` says the line above did, so in the bare text it opened a block. */
export function checkLine(leaf: Leaf, at: number, rules: LeafPlace, escaped: Uint8Array, above: boolean): boolean {
  const escape = lineEscape(leaf, at + 1, at < 0, rules)
  // C2-W-088: the round that escapes the opener above reads this line below that block, not below paragraph text.
  // Where the rule of a first line does not decide a line that starts with text, neither does the plan: the repair
  // reads the line there (carve-js#5470). A node of the tree at the line start takes no escape of its line.
  const asFirst = above ? lineEscape(leaf, at + 1, true, rules) : escape
  if (asFirst !== escape && (asFirst !== UNDECIDED || leaf.kinds[at + 1] === TEXT)) {
    undecide(leaf, 'line below an opener')
    return false
  }
  if (escape === UNDECIDED) undecide(leaf, `line start ${String.fromCharCode(code(leaf, at + 1))}`)
  else if (escape >= 0) escaped[escape] = 1
  return escape >= 0
}
