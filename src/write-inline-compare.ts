// The escaping test of the writer (C2-W-088 to C2-W-091): the written blocks are parsed again
// and compared with the tree they were written from. Where the parse reads a construct that the
// tree does not hold, the opener of that construct takes a backslash; where a construct of the
// tree did not form, it takes its other spelling (C2-W-005). What neither repairs is a loss.
import {
  BRACKET_CLOSE_CODE, BRACKET_OPEN, BRACKET_OPEN_CODE, CLOSE_BRACE, CODE_LIKE, CODE_MARK, endsWithCodeRun, ESCAPE_MARK,
  EXTENSION_MARK, LABEL_CODE, NAME_DOT, OPEN_BRACE, SHORTCUT_TAIL, isBareMark, isBracketMark, isExtensionNameChar,
  isQuoteRetryNeighbor, isStraightQuote, startsComparison,
} from './write-tables.ts'
import { repairDashBoundary } from './write-check-stageb.ts'
import { pushAll } from './arrays.ts'
import { treesEqual } from './ast-json.ts'
import {
  childNodes, isBreak, writtenInlines, type EmphasisNode,
  type Node, type StrongNode, type TextNode,
} from './ast.ts'
import { BACKSLASH } from './chars.ts'
import { BRACED_MARKS, CHARACTER_CLASSES, CLASS_MENTION } from './inline-tables.ts'
import { codePointAt, isMark, isWordCharacter } from './unicode.ts'
import { utf8Length } from './positions.ts'
import { braceBlock } from './write-attributes.ts'
import { contentClosers, endsInBlankLabel } from './write-bracket-run.ts'
import { spelledEnd } from './write-inline-text.ts'
import { writeInline, writeInlines } from './write-inline.ts'
import { textQuoteKind } from './write-plan-smart.ts'
import { intactStructure } from './write-structure.ts'
import { changes, type Check } from './write-check-state.ts'
import { changeForm, differingField, escapeAt, isEscaped, mark, sameValue } from './write-compare-values.ts'
import {
  BRACKETED, CLOSING_MARKS, endsLineWithCr, escapeEnd, escapeInContent, escapeLineStart, hasOtherForm,
  joinsNext, respell,
} from './write-check-openers.ts'
import { escapeOpener, openerShift } from './write-check-forest.ts'
import { earlierBraceRepair, endsWithOwnMark, repairTakenText, startsWithCloser } from './write-taken-text.ts'
import { holdsNothing } from './write-pairs.ts'
import { lastText, textsBelow } from './write-text-nodes.ts'
import {
  compareInline,
  isPending,
  repairCommentCloser,
  spelling,
  stepOverAbsorbed,
  stepOverLost,
} from './write-check.ts'
/** The cursor of a comparison of two inline lists: the next node of each, and the offset in a text of each. */
export interface Cursor {
  i: number
  vi: number
  j: number
  aj: number
  /** The last node of the expected list that started where a node of the parse starts, and the byte offset of that start, or -1. */
  anchor: number
  anchorByte: number
  /** Whether a node behind the cursor may still have a known place (`resumeByPlace`). */
  hasPlaces: boolean
}
export function isPaired(node: Node): node is EmphasisNode | StrongNode {
  return node.type === 'emphasis' || node.type === 'strong'
}
/** `escapeMark` for the closing mark of a node that ended early; the escape is kept as one of `c.closers`. */
export function escapeCloser(c: Check, nodes: readonly Node[], start: number, from: number, mark: string): boolean {
  if (!escapeMark(c, nodes, start, from, mark)) return false
  c.closers.add(c.escapes[c.escapes.length - 1]!)
  return true
}
/** C2-A-175: ruby pair text takes the escapes of a bracket, not those of a paired mark. */
export function markContent(node: Node, mark: string): readonly Node[] {
  return isBracketMark(mark) ? writtenInlines(node) : childNodes(node)
}
/** Asks for a backslash before the first bare `mark` in the text below `nodes`, from the offset `from` of the first node on. */
export function escapeMark(c: Check, nodes: readonly Node[], start: number, from: number, mark: string): boolean {
  for (let at = start; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type !== 'text') {
      if (escapeMark(c, markContent(node, mark), 0, 0, mark)) return true
      continue
    }
    const value = node.value
    for (let k = value.indexOf(mark, at === start ? from : 0); k >= 0; k = value.indexOf(mark, k + 1)) if (escapeAt(c, node, k)) return true
  }
  return false
}
/**
 * The content of an emphasis or strong node ended in the parse at the offset `vi` of `es[i]`: a
 * delimiter in the content closed it. C2-W-069: the braced form holds such content; where the
 * node is braced already, the delimiter takes a backslash (C2-W-093).
 */
export function closedEarly(c: Check, es: readonly Node[], i: number, vi: number, owner: Node): void {
  const mark = CLOSING_MARKS.get(owner.type)
  if (isPaired(owner) && hasOtherForm(c, owner)) {
    // C2-W-125: the parse read the neighbors behind the early closer otherwise; they are read again next round.
    changeForm(c, owner)
    c.cut = true
  } else if (mark !== undefined && escapeCloser(c, es, i, vi, mark)) {
    c.cut = true
    if (isPaired(owner)) c.earlyClosers.push([owner, c.escapes[c.escapes.length - 1]!])
  }
  else c.losses.push([owner, null])
}

/**
 * The start of the line that ended the leaf, from the first line `from` that the parse does not
 * hold. C2-B-102: a block takes the attribute lines directly above it, so the line that opened
 * the block is the first one behind such lines.
 */
export function openerLine(es: readonly Node[], from: number): number {
  let at = from
  while (at + 2 < es.length && isBraceLine(es[at]) && isBreak(es[at + 1])) at += 2
  return at
}

export function isBraceLine(node: Node | undefined): boolean {
  return node?.type === 'text' && node.value.startsWith(OPEN_BRACE) && node.value.endsWith(CLOSE_BRACE)
}

/** The content of `owner` ended in the parse before the expected node `es[i]`. */
export function endedEarly(c: Check, es: readonly Node[], i: number, owner: Node): void {
  // C2-W-016: a line that holds only a CR, and spaces, is a blank line once the line ending takes the CR.
  const line = isBreak(es[i]) ? es[i + 1] : undefined
  if (line?.type === 'text' && endsLineWithCr(line.value, 0)) {
    c.losses.push([line, 'value'])
    return
  }
  // C2-W-097: a backslash at the end of the text before took the markup of this node. A line break has no markup to take.
  if (i > 0 && !isBreak(es[i]) && escapeEnd(c, lastText(es[i - 1]), false)) return
  // C2-W-026, C2-W-092: the content ended at the start of a line, which opened a block.
  if (i > 0 && isBreak(es[i - 1])) escapeLineStart(c, es, openerLine(es, i), owner)
  else if (CLOSING_MARKS.has(owner.type)) closedEarly(c, es, i, 0, owner)
  else if (isBreak(es[i]) && i + 1 < es.length) escapeLineStart(c, es, openerLine(es, i + 1), owner)
  else c.losses.push([es[i] ?? owner, null])
}

/** C2-W-125, case six: the escape just placed is of the closing mark that starts the text `es[i]` behind a node. */
export function markLengthening(c: Check, es: readonly Node[], i: number): void {
  if (i > 0 && startsWithCloser(es[i - 1]!, es[i])) {
    const escape = c.escapes[c.escapes.length - 1]!
    c.lengthening.add(escape)
    if (isPaired(es[i - 1]!)) c.pairedLengthening.add(escape)
  }
}

/** Steps over the characters that the expected text `e` and the parsed text `a` share at the cursor. False where they differ. */
export function matchCharacters(c: Check, e: TextNode, a: TextNode, at: Cursor, es: readonly Node[], owner: Node): boolean {
  const value = e.value
  const other = a.value
  const length = Math.min(value.length - at.vi, other.length - at.aj)
  for (let k = 0; k < length; k++) {
    if (value.charCodeAt(at.vi + k) === other.charCodeAt(at.aj + k)) continue
    // C2-W-125: behind a content that ended early the parse holds the rest of that content as text, which opens nothing.
    if (c.cut) return false
    // C2-W-124, C2-W-091: the blanks that start a line are dropped by the parse. They are the loss of the text, and the
    // comparison goes on behind them, so that a construct there is reported in the same round.
    if (isBlank(value.charCodeAt(at.vi + k)) && atLineStart(e, es, at.i, at.vi + k, owner)) {
      c.losses.push([e, 'value'])
      at.vi += k
      at.aj += k
      while (isBlank(value.charCodeAt(at.vi))) at.vi++
      return matchCharacters(c, e, a, at, es, owner)
    }
    // The parse read a character of the text as markup, such as a backslash before punctuation (C2-W-097).
    repairMismatchedCharacter(c, e, other, at, es, owner, k)
    return false
  }
  at.vi += length
  at.aj += length
  if (at.aj === other.length) {
    at.j++
    at.aj = 0
  }
  return true
}

/** Record the first mismatch after the shared text prefix. */
function repairMismatchedCharacter(c: Check, e: TextNode, other: string, at: Cursor,
  es: readonly Node[], owner: Node, k: number): void {
  if (earlierBraceRepair(c, es, at.i, at.vi + k)) return
  const target = caseOneBraceAt(c, owner, e, at.vi + k)
  if (!escapeAt(c, e, target)) differingCharacter(c, e, other, at, k)
  else if (at.vi + k === 0) markLengthening(c, es, at.i)
}

/** A brace behind equals is the case-one repair when it prevents its owner from forming. */
function caseOneBraceAt(c: Check, owner: Node, text: TextNode, at: number): number {
  return c.stageB && CLOSING_MARKS.has(owner.type) &&
    text.value[at + 1] === OPEN_BRACE ? at + 1 : at
}

/** C2-I-089: a footnote reference shape in a note reads as its source, its backslashes too, so its bracket takes one. */
export function differingCharacter(c: Check, e: TextNode, other: string, at: Cursor, k: number): void {
  if (other.charCodeAt(at.aj + k) !== BACKSLASH || !escapeNoteReference(c, e, at.vi + k)) c.losses.push([e, 'value'])
}

/**
 * C2-I-089: escapes the `[` of the earliest `[^` before `to` in `node` whose label is still open at `to`: inside an
 * inline footnote that shape is text kept as written, so a backslash of the writer in it would read as a character.
 */
export function escapeNoteReference(c: Check, node: TextNode, to: number): boolean {
  const value = node.value
  let open = -1
  for (let at = 0; at < to; at++) {
    const code = value.charCodeAt(at)
    if (code === BACKSLASH) at++
    else if (code === BRACKET_CLOSE_CODE) open = -1
    else if (open < 0 && code === BRACKET_OPEN_CODE && value.charCodeAt(at + 1) === LABEL_CODE && !isEscaped(c, node, at)) open = at
  }
  return open >= 0 && escapeAt(c, node, open)
}

/** The parse ended inside the text node `es[at.i]` of `owner`. */
export function parseEndsInText(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node): boolean {
  // C2-W-125: the node before read on into this text; once its repair closes it in place, the text reads as written.
  if (c.cut) return false
  // C2-W-016: a CR that ends a line is read as part of the line ending, and no spelling keeps it,
  // nor the spaces before it, which then end the line.
  if (es[at.i]?.type === 'text' && endsLineWithCr((es[at.i] as TextNode).value, at.vi)) {
    c.losses.push([es[at.i]!, 'value'])
    return false
  }
  if (repairTakenText(c, es, at.i, at.vi)) return false
  // C2-W-026, C2-W-092: the content ended at the start of a line, which opened a block.
  if (at.vi === 0 && at.i > 0 && isBreak(es[at.i - 1])) escapeLineStart(c, es, openerLine(es, at.i), owner)
  else if (CLOSING_MARKS.has(owner.type)) closedEarlyInText(c, es, at, owner)
  else c.losses.push(endOfContentLoss(c, es, as, at, owner) ?? [owner, null])
  return false
}

/** Whether a blank line stands behind `from` in `value`, which `next` follows. */
function opensBlankLine(value: string, from: number, next: Node | undefined): boolean {
  return /^[ \t\r]*\n[ \t\r]*\n/u.test(next?.type === 'soft_break' ? `${value.slice(from)}\n` : value.slice(from))
}

/**
 * C2-W-020, C2-W-124: the loss of a text at the end of a leaf: its last line feeds, which the line ending of the leaf
 * takes, a blank line that split its block, or a blank text in a title that reads back empty. Null where the parse
 * lost anything else.
 */
function endOfContentLoss(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node): [Node, string | null] | null {
  const text = es[at.i]
  if (text?.type !== 'text') return null
  const isLast = es.slice(at.i + 1).every(holdsNothing)
  if ((owner === c.splitLeaf || (isLast && c.w.besideLosses)) && opensBlankLine(text.value, at.vi, es[at.i + 1])) return [text, 'value']
  if (!isLast) return null
  if (c.inTitle && as.length === 0 && /^[ \t]*$/u.test(text.value)) return [text, text.value === '' ? null : 'value']
  return text.value.includes('\n', at.vi) && /^[ \t\r\n]*$/u.test(text.value.slice(at.vi)) ? [text, 'value'] : null
}

/** `closedEarly`, keeping where the text starts in the parse when its own closer took the backslash (C2-W-088). */
function closedEarlyInText(c: Check, es: readonly Node[], at: Cursor, owner: Node): void {
  const placed = c.escapes.length
  closedEarly(c, es, at.i, at.vi, owner)
  const escape = c.escapes.at(-1)
  const text = es[at.i]
  if (c.escapes.length > placed && escape !== undefined && escape[0] === text && c.closers.has(escape) && at.anchor === at.i) {
    c.textStarts.set(escape[0], { byte: at.anchorByte, flags: c.flags })
  }
}

/**
 * C2-W-069: a bare emphasis or strong whose content starts or ends with its own mark, unescaped. Glued to the opener
 * or the closer, that mark could pair, so the node takes its braced form (carve#6469).
 */
export function markAtContentEdge(c: Check, owner: Node): boolean {
  if (!isPaired(owner) || !hasOtherForm(c, owner)) return false
  const mark = CLOSING_MARKS.get(owner.type)!
  const first = owner.children[0]
  return (first?.type === 'text' && first.value.startsWith(mark) && !isEscaped(c, first, 0)) || endsWithOwnMark(c, owner)
}

/** The text node `es[at.i]` is matched to its end; the parse may hold more text behind it. */
export function afterTextNode(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node, aligned: boolean): boolean {
  at.i++
  at.vi = 0
  if (at.aj === 0 || es[at.i]?.type === 'text') return true
  // The parse has more text here: the node after the text did not form. At the end of the content
  // the closing mark did not close, as a mark of the content glued to it makes a longer run (C2-W-093).
  if (es[at.i] === undefined) {
    if (!extendedTextFieldLoss(c, es[at.i - 1], as[at.j], at.aj, aligned)) readOnPastEnd(c, owner)
  }
  else if (at.j + 1 >= as.length && isPaired(owner) && !joinsNext(es, at.i) && !holdsSpelling(c, es[at.i]!, as[at.j]!, at.aj)) {
    closedEarly(c, es, at.i, 0, owner)
  }
  else return compareAfterTextNode(c, es, as, at)
  return false
}

/** A field suffix that the reader folds into the text changes its value, not its parent node. */
function extendedTextFieldLoss(c: Check, node: Node | undefined, read: Node | undefined,
  offset: number, aligned: boolean): boolean {
  if (!aligned || node?.type !== 'text' || read?.type !== 'text') return false
  const suffix = braceBlock(node)
  if (suffix === '' || read.value.slice(offset) !== suffix) return false
  if (!intactStructure(c)) return false
  c.losses.push([node, 'value'])
  return true
}
/** Compare the next inline after the parsed text has read beyond the expected text. */
function compareAfterTextNode(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  c.parsed = as
  c.parsedAt = at.j
  c.parsedOffset = at.aj
  const node = es[at.i]!
  const parsed = as[at.j]
  const fragment = parsed?.type === 'text' ? parsed.value.slice(at.aj) : ''
  if (c.w.lost.has(node)) return stepOver(c, es, as, at)
  const losses = c.losses.length
  if (respell(c, es, at.i)) return stepOver(c, es, as, at)
  if (splitAtomLoss(c, node, fragment)) return stepOver(c, es, as, at)
  return c.losses.length > losses && stepOver(c, es, as, at)
}
/** A partial text prefix of an atom's spelling belongs to the atom when the parser split its form. */
function splitAtomLoss(c: Check, node: Node, fragment: string): boolean {
  if (node.type === 'text' || fragment.length === 0) return false
  const spelled = writeInlines(c.w, [node], c.flags)
  if (!spelled.startsWith(fragment) && !fragment.startsWith(spelled)) return false
  c.losses.push([node, null])
  return true
}

/** The content of `owner` read on past its end: its closing mark did not close there. */
export function readOnPastEnd(c: Check, owner: Node): void {
  // C2-W-069: a content mark glued to the closer could close the node, so the braced form holds it, whatever stands
  // behind the node (carve#6469). The parse took that text into the node, so nothing there asks this round.
  if (markAtContentEdge(c, owner)) {
    changeForm(c, owner)
    c.cut = true
    return
  }
  // C2-W-125: repair a bracketed owner's content pairing first. Otherwise a brace before the closing mark can
  // read as a braced opener and takes the mark before case five tries the closer. Read the content again next round.
  if (BRACKETED.has(owner.type) && escapeInContent(c, owner)) {
    c.cut = true
    return
  }
  if (escapeOpeningBrace(c, owner)) {
    c.readOn.add(c.escapes[c.escapes.length - 1]!)
    c.cut = true
    return
  }
  if (escapeInContent(c, owner) || escapeEnd(c, lastText(owner), true)) {
    c.cut = true
    return
  }
  // C2-W-069: a closing mark that cannot close where it stands, as behind a space, closes in the braced form.
  if (isPaired(owner) && hasOtherForm(c, owner)) changeForm(c, owner)
  else c.losses.push([owner, null])
}

/** C2-W-125, case one: the last brace of the content of `owner` that reads as a braced opener, with its mark behind it. */
export function escapeOpeningBrace(c: Check, owner: Node): boolean {
  const text = lastText(owner)
  if (text === null) return false
  const value = text.value
  const closer = CLOSING_MARKS.get(owner.type) ?? ''
  for (let at = value.lastIndexOf(OPEN_BRACE); at >= 0; at = value.lastIndexOf(OPEN_BRACE, at - 1)) {
    const next = at + 1 < value.length ? value[at + 1]! : closer
    if (next !== '' && BRACED_MARKS.includes(next) && !isEscaped(c, text, at)) {
      const placed = escapeAt(c, text, at)
      const escape = c.escapes.at(-1)
      if (placed && next === closer && escape !== undefined) c.ownerOpeners.add(escape)
      return placed
    }
    if (at === 0) break
  }
  return false
}

/** Whether the text `a` holds the spelling of `e` from `offset` on: `e` did not form, and the content around it did not end there. */
export function holdsSpelling(c: Check, e: Node, a: Node, offset: number): boolean {
  if (a.type !== 'text') return false
  const spelled = writeInlines(c.w, [e], c.flags).replace(/\\([!-/:-@[-`{-~])/g, '$1')
  return a.value.startsWith(spelled, offset)
}

/** Compares the expected text at the cursor with the parse; false where the lists cannot be compared further. */
export function matchText(c: Check, e: TextNode, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node): boolean {
  const value = e.value
  const a = as[at.j]
  if (a === undefined) return parseEndsInText(c, es, as, at, owner)
  if (a.type !== 'text') return skipConstruct(c, e, es, a, at, owner)
  const aligned = at.vi === 0 && at.aj === 0 && at.anchor === at.i
  if (!matchCharacters(c, e, a, at, es, owner)) return false
  reportMatchedTextField(c, e, a, at, aligned)
  return at.vi < value.length || afterTextNode(c, es, as, at, owner, aligned)
}
/** Compare fields only after the entire text node has matched in a surviving slot. */
function reportMatchedTextField(c: Check, expected: TextNode, actual: TextNode, at: Cursor, aligned: boolean): void {
  if (!aligned || expected.value.length === 0 || at.vi !== expected.value.length || at.aj !== 0 || !intactStructure(c)) return
  const field = differingField(c, expected, actual)
  if (field !== null) c.losses.push([expected, field])
}

/**
 * The node `es[at.i]` did not form, so its markup stands in the text of the parse. Steps over it
 * there, so that one round also finds what behind it did not read back (C2-W-091). False where
 * the text of the parse does not hold the node as it was written.
 */
export function stepOver(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const a = as[at.j]
  const spelled = writeInlines(c.w, [es[at.i]!], c.flags)
  // An escape in the node is one character of the text, so the two do not compare by length.
  if (a?.type !== 'text' || spelled.includes(ESCAPE_MARK) || !a.value.startsWith(spelled, at.aj)) return false
  at.aj += spelled.length
  if (at.aj === a.value.length) {
    at.j++
    at.aj = 0
  }
  at.i++
  return true
}

export function isBlank(value: number): boolean {
  return value === 32 || value === 9
}

/** Whether the offset `at` of `e`, the node `es[i]` of `owner`, starts a line of the written content. */
export function atLineStart(e: TextNode, es: readonly Node[], i: number, at: number, owner: Node): boolean {
  if (at > 0) return e.value[at - 1] === '\n'
  return i > 0 ? isBreak(es[i - 1]) : owner.type === 'paragraph' || owner.type === 'cell_paragraph'
}

/**
 * Where the construct `a` starts in `e`: past the blanks that start a line, which the parse drops (a lost value,
 * C2-W-124), except for a comment, whose source holds them (C2-I-023).
 */
export function constructStart(e: TextNode, es: readonly Node[], at: Cursor, a: Node, owner: Node): number {
  const value = e.value
  if (a.type === 'comment' || !atLineStart(e, es, at.i, at.vi, owner)) return at.vi
  let start = at.vi
  while (isBlank(value.charCodeAt(start))) start++
  return start
}

/**
 * C2-I-118: in a group past the depth cap, a bracket construct the parse read over text of the tree opens on the last
 * bracket the reader pushed, and the bare brackets of the text behind it are text only because the stack was full.
 * Its escape frees one entry, so the next round reads the same construct on the next bracket. Records the opener
 * and the end of the construct in the text for `escapeCappedRun` or the Stage B kind rescue.
 */
export function recordCappedRun(c: Check, e: TextNode, from: number, end: number, shift: number): void {
  if (c.w.planWhy !== 'depth cap' && !(c.stageB && c.rescueRound)) return
  const value = e.value
  const stop = end < 0 ? value.length : end
  let at = from
  while (at < stop && (value[at] === ' ' || value[at] === '\t')) at++
  at += shift
  if (value[at] === BRACKET_OPEN && c.marks.get(e)?.get(at) === true) c.capped.push([e, at, stop])
}

/**
 * C2-I-118: where the escape of one capped opener is all a round asks, the rounds after it would escape each bare
 * bracket behind it in turn, one per round. Those escapes are placed in this round; `trimCappedRuns` keeps as many
 * of them as the rounds would have placed.
 */
export function escapeCappedRun(c: Check): void {
  const capped = c.capped[0]
  c.capped.length = 0
  if (capped === undefined || c.escapes.length !== 1 || c.retracted.length + c.forms.length > 0) return
  const [e, opener, stop] = capped
  if (c.escapes[0]![0] !== e || c.escapes[0]![1] !== opener) return
  const value = e.value
  for (let at = value.indexOf(BRACKET_OPEN, opener + 1); at >= 0 && at < stop; at = value.indexOf(BRACKET_OPEN, at + 1)) {
    if (escapeAt(c, e, at)) c.w.cappedRuns.push([e, at])
  }
}

/** C2-I-089: a caret pair that a probe of note content reads, where the note's parse in its context holds none. */
export function inNoteOnly(c: Check, a: Node): boolean {
  return c.note !== null && (a.type === 'footnote_ref' || a.type === 'inline_footnote')
}

export const BRACKET_CONSTRUCTS: ReadonlySet<string> = new Set([
  'footnote_ref', 'inline_footnote', 'link', 'span', 'image', 'inline_extension',
])

/**
 * Whether the parse in its context reads a bracket construct where the note `e` is written: in
 * the nodes from the place of `e` on whose start lies within twice the length of its text and its sigil, which bounds
 * its written form with every character escaped.
 */
export function readsBracketConstruct(c: Check, e: Node): boolean {
  const list = c.parsed
  const first = list[c.parsedAt]
  if (first === undefined) return false
  const stop = (first.pos?.startOffset ?? 0) + bracketWindow(e)
  for (let at = c.parsedAt; at < list.length; at++) {
    const node = list[at]!
    if (at > c.parsedAt && (node.pos === undefined || node.pos.startOffset >= stop)) break
    if (holdsBracketConstruct(node)) return true
  }
  return false
}

/** Whether `owner` holds only balanced brackets before the blank caret label at its end, and the parse reads a construct there. */
export function endsOnReadBlankLabel(c: Check, owner: Node): boolean {
  if (!readsBracketConstruct(c, owner)) return false
  const open: [TextNode, number][] = []
  const closers = contentClosers(owner, () => true, c.w.switches, null, open)
  return closers.every(([, , partner]) => partner !== null) && open.some(([text, at]) => endsInBlankLabel(owner, text, at))
}

/** Twice the length of the text of `e` and its sigil, which bounds its written form with every character escaped. */
export function bracketWindow(e: Node): number {
  return 2 * (textsBelow(e).reduce((total, text) => total + utf8Length(text.value), 0) + 3)
}

export function holdsBracketConstruct(node: Node): boolean {
  const pending = [node]
  for (let below = pending.pop(); below !== undefined; below = pending.pop()) {
    if (BRACKET_CONSTRUCTS.has(below.type)) return true
    pushAll(pending, childNodes(below))
  }
  return false
}

/**
 * As `readsBracketConstruct` for `es[i]`, with the window behind the text the parse read in its place, which can hold
 * text before it. The siblings the tree holds behind it, matched in order, are no construct.
 */
export function readsOtherBracketConstruct(c: Check, es: readonly Node[], i: number): boolean {
  const list = c.parsed
  const first = list[c.parsedAt]
  if (first === undefined) return false
  const stop = (first.pos?.endOffset ?? 0) + bracketWindow(es[i]!)
  let next = i + 1
  for (let at = c.parsedAt; at < list.length; at++) {
    const node = list[at]!
    if (at > c.parsedAt && (node.pos === undefined || node.pos.startOffset >= stop)) break
    // Text of the tree can join the text around it in the parse, so only the other siblings are matched.
    while (es[next]?.type === 'text') next++
    if (next < es.length && treesEqual(es[next]!, node)) next++
    else if (holdsBracketConstruct(node)) return true
  }
  return false
}

/** Whether the bare brackets of `e` in `[from, to)` close each other as ordinary brackets. */
export function bracketsBalance(c: Check, e: TextNode, from: number, to: number): boolean {
  let depth = 0
  for (let at = from; at < to; at++) {
    const char = e.value[at]
    if (!isBracketMark(char) || isEscaped(c, e, at)) continue
    depth += char === BRACKET_OPEN ? 1 : -1
    if (depth < 0) return false
  }
  return depth === 0
}

/** The escapes `escapes` of a construct's opener: a case-five repair in a note, else an opener, and a read-on brace. */
export function keepOpenerEscapes(c: Check, escapes: readonly [TextNode, number][], caret: boolean, owner: Node): void {
  for (const escape of escapes) {
    (caret ? c.closers : c.constructs).add(escape)
    if (!caret && readsIntoCloser(owner, escape)) c.readOn.add(escape)
  }
}

/**
 * C2-W-125, case one, C2-W-088: the brace that ends the content of `owner` reads with the closing mark of `owner` as a
 * braced opener, so `owner` reads on. That is a repair of the tree's own node and gives no kind; like an opener, it
 * goes before the repairs beside it.
 */
export function readsIntoCloser(owner: Node, [text, at]: [TextNode, number]): boolean {
  return text.value[at] === OPEN_BRACE && at === text.value.length - 1 && lastText(owner) === text &&
    !BRACKETED.has(owner.type) && CLOSING_MARKS.has(owner.type)
}

/** The parse read a construct where the tree has text: escapes its opener and steps over it (C2-W-091). */
export function skipConstruct(c: Check, e: TextNode, es: readonly Node[], a: Node, at: Cursor, owner: Node): boolean {
  // C2-W-125: behind a content that ended early, the parse can open a construct on the markup of the tree.
  if (c.cut) return false
  const quoted = comparisonBehindQuote(es[at.i - 2], es[at.i - 1], e, at.vi, a)
  const pos = a.pos
  const end = pos === undefined ? -1 : spelledEnd(c.w, e, constructStart(e, es, at, a, owner), pos.endOffset - pos.startOffset, c.flags)
  const caret = inNoteOnly(c, a)
  const before = c.escapes.length
  // C2-I-089: a probe reads the content of a note out of it, where a caret pair opens a construct. In the note it opens
  // nothing and its brackets are ordinary: a pair of them stays bare, and a lone one takes a backslash of C2-W-125,
  // case five, which gives no kind (C2-W-088).
  if (caret && end >= 0 && bracketsBalance(c, e, at.vi, end)) {
    // nothing to escape
  } else if (quoted) escapeAt(c, e, at.vi + 1)
  else escapeOpener(c, es, at.i, at.vi, a)
  keepOpenerEscapes(c, c.escapes.slice(before), caret, owner)
  if (pos === undefined) return false
  if (!quoted) recordCappedRun(c, e, at.vi, end, openerShift(a))
  if (end < 0) {
    escapeInnerQuotes(c, es, at.i, at.vi, a)
    return false
  }
  at.vi = end
  at.j++
  if (at.vi === e.value.length) {
    at.i++
    at.vi = 0
  }
  return true
}

/** Report quote neighbors in a construct's span after its opener escape, except delimiters that cannot open. */
export function escapeInnerQuotes(c: Check, es: readonly Node[], i: number, from: number, a: Node): void {
  const pos = a.pos!
  const quotes = new Map<number, string>()
  const pending = [...childNodes(a)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'smart_punctuation' && node.pos !== undefined) quotes.set(node.pos.startOffset, node.kind)
    pushAll(pending, childNodes(node))
  }
  if (quotes.size === 0) return
  const e = es[i] as TextNode
  const escapes = c.w.escapes.get(e) ?? []
  let offset = pos.startOffset + utf8Length(writeInline(c.w, e, c.flags)) - utf8Length(e.value.slice(0, from)) -
    escapes.filter((at) => at < from).length
  for (let k = i + 1; k < es.length && offset < pos.endOffset; k++) {
    const node = es[k]!
    const kind = quotes.get(offset)
    const next = textAt(es, k + 1)
    if (node.type === 'smart_punctuation' && kind !== undefined && kind !== node.kind && next !== null &&
      !terminalDelimiter(next, es, k + 1) && !readsBackAsText(node.source, node.kind, es[k - 1], next)) escapeSmartNeighbor(c, next, false)
    offset += utf8Length(writeInline(c.w, node, c.flags))
  }
}

/**
 * C2-W-125, case two: where the text before a quote gives its kind once the construct is escaped, the right neighbor
 * decides nothing and keeps no backslash; the next round reads the quote again.
 */
export function readsBackAsText(source: string, kind: string, prior: Node | undefined, next: TextNode): boolean {
  if (prior?.type !== 'text' || !isStraightQuote(source)) return false
  const previous = prior.value.codePointAt(prior.value.length - 1)
  const following = next.value.codePointAt(0)
  if (previous === undefined || following === undefined || (previous >= 0xdc00 && previous < 0xe000)) return false
  return textQuoteKind(source, previous, following) === kind
}

/** C2-I-047: a slash or star with no following character cannot open a paired span. */
export function terminalDelimiter(next: TextNode, es: readonly Node[], index: number): boolean {
  return isBareMark(next.value) && index === es.length - 1
}

/** C2-W-125, case seven: escaping a comparison's first character would turn the preceding right quote left. */
export function comparisonBehindQuote(prior: Node | undefined, before: Node | undefined,
  text: TextNode, at: number, parsed: Node): boolean {
  const neighbor = prior?.type === 'text' ? prior.value.at(-1) : undefined
  return before?.type === 'smart_punctuation' &&
    (before.kind === 'right_single_quote' || before.kind === 'right_double_quote') &&
    isQuoteRetryNeighbor(neighbor) &&
    parsed.type === 'smart_punctuation' &&
    (parsed.kind === 'not_equal' || parsed.kind === 'less_than_or_equal' || parsed.kind === 'greater_than_or_equal') &&
    startsComparison(text.value, at)
}

/**
 * C2-I-036: the parse can read the brace block beside `es[i]` as its attributes.
 * C2-I-105: the side a quote opens to, and the length of a dash, follow from the characters around.
 */
export function readsNeighbor(c: Check, e: Node, es: readonly Node[], i: number, a: Node): boolean {
  const next = textAt(es, i + 1)
  if (next !== null && a.attrs !== undefined && !sameValue(e.attrs, a.attrs) && next.value.startsWith(OPEN_BRACE)) {
    return escapeAt(c, next, 0)
  }
  // C2-I-015: a backtick behind a closing run makes it longer, so the span reads on into the text behind it.
  // C2-I-090: a name character behind a mention or a tag makes the name longer.
  if (next !== null && readsOn(e, next) && differingField(c, e, a) !== null) {
    if (!escapeAt(c, next, 0)) return false
    c.lengthening.add(c.escapes[c.escapes.length - 1]!)
    return true
  }
  if (e.type !== 'smart_punctuation' || a.type !== 'smart_punctuation' || (e.kind === a.kind && e.source === a.source)) return false
  return escapeSmartSideAfterConstruct(c, es, i, next)
}

/** A text quote whose own opener is being escaped can restore the following smart quote on the next parse. */
export function escapeSmartSideAfterConstruct(c: Check, es: readonly Node[], i: number, next: TextNode | null): boolean {
  const before = c.escapes.length
  const changed = escapeSmartSide(c, textAt(es, i - 1), next)
  const prior = textAt(es, i - 1)
  if (prior !== null && isStraightQuote(prior.value.at(-1)) &&
    [...c.constructs].some(([node, at]) => node === prior && at === prior.value.length - 1)) {
    for (const escape of c.escapes.slice(before)) c.behind.set(escape, prior)
  }
  return changed
}

/** C2-I-105: the smart punctuation between `before` and `next` read as another kind; a neighbor takes the backslash. */
export function escapeSmartSide(c: Check, before: TextNode | null, next: TextNode | null): boolean {
  const leftChanges = isPending(c, before ?? undefined)
  if (next !== null && escapeSmartNeighbor(c, next, leftChanges)) return true
  // Where the text before it changes in this round, the next round reads its direction again.
  return before !== null && !leftChanges && escapeAt(c, before, before.value.length - 1)
}

/**
 * The neighbor of a quote that read in another direction takes the backslash. `leftChanges` says the text before the
 * quote takes an escape in this round, so the escape of a sigil opener behind it would not turn the quote: C2-W-125,
 * case seven, puts the backslash before the bracket of that opener.
 */
export function escapeSmartNeighbor(c: Check, next: TextNode, leftChanges: boolean): boolean {
  if (moveSigilEscape(c, next)) return true
  const bracket = leftChanges ? sigilBracket(c, next) : -1
  return (bracket > 0 && escapeAt(c, next, bracket)) || escapeComparison(c, next) || escapeAt(c, next, 0)
}

/** The bracket of the sigil opener `:name[` at the start of `next` while it is bare, or -1. */
export function sigilBracket(c: Check, next: TextNode): number {
  const value = next.value
  if (value[0] !== EXTENSION_MARK) return -1
  let bracket = 1
  while (bracket < value.length && isExtensionNameChar(value.charCodeAt(bracket))) bracket++
  return bracket === 1 || value[bracket] !== BRACKET_OPEN || isEscaped(c, next, bracket) ? -1 : bracket
}

/** C2-W-125, case seven: the second character of a comparison sign can take the escape without flipping a quote. */
export function escapeComparison(c: Check, next: TextNode): boolean {
  const value = next.value
  if (value.length < 2 || !startsComparison(value, 0)) return false
  return escapeAt(c, next, 1)
}

/**
 * C2-W-125, case seven: the escape of the sigil opener `:name[` at the start of `next` changed the
 * direction of the quote before it, so the backslash goes before the bracket of that opener.
 */
export function moveSigilEscape(c: Check, next: TextNode): boolean {
  if (!isEscaped(c, next, 0)) return false
  const bracket = sigilBracket(c, next)
  if (bracket < 0) return false
  c.retracted.push([next, 0])
  mark(c, next, 0, false)
  return escapeAt(c, next, bracket)
}

/**
 * Whether the text `next` can read on into the end of the spelling of `node`: a closing backtick run, a name, or a
 * link tail or label behind a shortcut reference (C2-I-069, C2-I-072).
 */
export function readsOn(node: Node, next: TextNode): boolean {
  if (node.attrs !== undefined) return false
  if (node.type === 'link' || node.type === 'image') return node.refForm === 'shortcut' && SHORTCUT_TAIL.test(next.value)
  if (node.type === 'mention' || node.type === 'tag') return continuesName(next.value)
  return endsWithCodeRun(node) && next.value.startsWith(CODE_MARK)
}

/** C2-I-092: a name character, a dot, a word character or a mark behind a name makes it longer or unformed. */
function continuesName(value: string): boolean {
  const code = codePointAt(value, 0, value.length)
  return code >= 0 && code < 128 && (CHARACTER_CLASSES[code]! & CLASS_MENTION) !== 0 || code === NAME_DOT ||
    isWordCharacter(code) || isMark(code)
}

export function textAt(nodes: readonly Node[], at: number): TextNode | null {
  const node = nodes[at]
  return node?.type === 'text' ? node : null
}

export function isLostCode(c: Check, node: Node | undefined): boolean {
  return node !== undefined && node.type === 'code' && c.w.lost.has(node)
}

/** Compares an expected node that is no text with the parse. Returns false where the lists cannot be compared further. */
export function compareMismatchedNode(c: Check, e: Node, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  // C2-W-125: behind a content that ended early the parse reads its neighbors otherwise.
  if (c.cut) return false
  c.parsed = as
  c.parsedAt = at.j
  c.parsedOffset = at.aj
  if (c.w.lost.has(e)) return stepOver(c, es, as, at) || stepOverLost(c, e, es, as, at)
  const losses = c.losses.length
  if (respell(c, es, at.i)) return stepOver(c, es, as, at)
  // A confirmed loss may still be followed by another node in the same parsed text.
  if (c.losses.length > losses && stepOver(c, es, as, at)) return true
  return stepOverLost(c, e, es, as, at)
}

export function matchNode(c: Check, e: Node, es: readonly Node[], as: readonly Node[], at: Cursor, owner: Node): boolean {
  const a = as[at.j]
  if (a === undefined) {
    endedEarly(c, es, at.i, owner)
    return false
  }
  if (a.type !== e.type || at.aj > 0) {
    return compareMismatchedNode(c, e, es, as, at)
  }
  if (isLostCode(c, es[at.i + 1])) {
    // C2-W-112: the code spans behind this one were written into it and reported.
    at.i++
    while (isLostCode(c, es[at.i])) at.i++
    at.j++
    return true
  }
  if (e.type === 'smart_punctuation' && repairDashBoundary(c, es, as, at, owner)) return true
  if (readsNeighbor(c, e, es, at.i, a)) return false
  repairCommentCloser(c, es, at.i, e, a)
  const outer = c.cut
  const asked = changes(c)
  c.cut = false
  c.around.push([es, at.i, c.flags])
  compareInline(c, e, a)
  c.around.pop()
  // C2-W-125: a content that read on or ended early was repaired inside; behind it the parse is read again next round.
  if (changes(c) > asked && BRACKETED.has(e.type) && extentDiffers(c, e, a)) c.cut = true
  c.cut ||= outer
  at.i++
  at.j++
  return CODE_LIKE.has(e.type) && differingField(c, e, a) !== null ? stepOverAbsorbed(c, e, es, as, a, at) : true
}

/** Whether the parse node `a` spans other bytes than the spelling of `e` it was read from, on one line. */
export function extentDiffers(c: Check, e: Node, a: Node): boolean {
  const pos = a.pos
  const own = spelling(c, [e])
  return pos !== undefined && !own.includes('\n') && pos.endOffset - pos.startOffset !== utf8Length(own)
}
