// Escaping openers, closers and paired marks during writer comparison.
// The escaping test of the writer (C2-W-088 to C2-W-091): the written blocks are parsed again
// and compared with the tree they were written from. Where the parse reads a construct that the
// tree does not hold, the opener of that construct takes a backslash; where a construct of the
// tree did not form, it takes its other spelling (C2-W-005). What neither repairs is a loss.
import { firstReadLine } from './write-check-cr-lines.ts'
import {
  ATTR_EQUALS, BRACED_PAIR, BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, CLOSE_BRACE, CODE_MARK, DASH_OFFSET,
  DASH_START, EXTENSION_MARK, JOINING, LABEL_MARK, NON_BRACE_OR_CARET, NOTE_OPEN, OPEN_BRACE,
  blocksExtension, invalidExtensionEnd, isBracketMark, isExtensionNameChar, isExtensionStart, isOrderedDelimiter,
  joinsMarkup,
} from './write-tables.ts'
import { pairChildren, writesFallback } from './write-pairs.ts'
import {
  bracketChildren, BracketRun, type Closer, crossNoteBoundary, endsInBlankLabel, enterNoteChild, lateClosers, passCaretPair,
  nestNote, noteFragments, reserveCaret, scanTextNote,
  type TextNoteScan,
} from './write-bracket-run.ts'
import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, isBreak, type LinkNode, type Node, type SpanNode, type TextNode, writtenInlines } from './ast.ts'
import { classRunEnd, emptyMemo, readAttributeBlock } from './attributes.ts'
import { CLASS_KEY_REST } from './inline-tables.ts'
import { isAttributeLine } from './lines.ts'
import { isAsciiAlphanumeric } from './unicode.ts'
import { CaretPairMemo } from './write-caret-memo.ts'
import { escapeCloserOf } from './write-check-forest.ts'
import { keepCaret, type CaretPairs, caretText, holdsCaretPair } from './write-pending-note.ts'
import { tableRepair } from './write-check-stageb.ts'
import { keyIsContent, leadingCaret } from './write-inline-links.ts'
import { AT_PAIRED_END, IN_BRACKET, IN_EMPHASIS, IN_NOTE, IN_STRONG, writeInlines } from './write-inline.ts'
import { type Attempt, isBracedAnyway, recordedRaw, type ReadbackWriter, type Writer } from './write-state.ts'
import { type Check, createCheck } from './write-check-state.ts'
import { changeForm, escapeAt, firstTextBelow, isEscaped, mark } from './write-compare-values.ts'

import {
  closerOf,
  escapeAcrossCloser,
  escapeBracket,
  escapeCloser,
  escapeContentConstruct,
  escapeContentLine,
  escapeMark,
  escapeOpeningBrace,
  escapeUnclosedBrackets,
  holdsLostBreak,
  holdsPairingMark,
  isPaired,
  markAtContentEdge,
  noneForms,
  readsBracketConstruct,
  readsOtherBracketConstruct,
  textAt,
} from './write-check.ts'
import { lastText, textsBelow } from './write-text-nodes.ts'
import { CLOSING_MARKS } from './write-closing-marks.ts'
type TextNoteWriter = ReadbackWriter & Pick<Writer, 'caseEightLinks' | 'escapes' | 'noteShields' | 'bareCarets' | 'caretPairs'>
/**
 * The offsets at which a line that reads as a block opener can be made text, best first (C2-W-092).
 * C2-W-099: of a hyphen run the second hyphen. An ordered marker is escaped at its delimiter,
 * since a backslash before a digit or a letter is no escape (C2-I-012).
 */
export function openerOffsets(value: string): number[] {
  const offsets: number[] = []
  if (value.startsWith(DASH_START)) offsets.push(DASH_OFFSET)
  offsets.push(0)
  let end = 0
  while (end < value.length && isAsciiAlphanumeric(value.charCodeAt(end))) end++
  if (end > 0 && (isOrderedDelimiter(value[end]))) offsets.push(end)
  return offsets
}

/** The text nodes from `nodes[from]` up to the first other node: the opener of a line may span them (C2-W-092). */
export function leadingTexts(nodes: readonly Node[], from: number): TextNode[] {
  const texts: TextNode[] = []
  for (let at = from; nodes[at]?.type === 'text'; at++) texts.push(nodes[at] as TextNode)
  return texts
}

export function joinedValue(texts: readonly TextNode[]): string {
  return texts.length === 1 ? texts[0]!.value : texts.map((text) => text.value).join('')
}

/**
 * C2-B-130, C2-W-090: the spaces that lead a line of a line block are content, so its opener is escaped at its first
 * mark behind them.
 */
export function lineOpenerOffsets(value: string): number[] {
  let lead = 0
  while (value.charCodeAt(lead) === 32) lead++
  return lead > 0 && lead < value.length ? [lead] : []
}

/** Escapes the opener of the text that `texts` hold joined, at the character it falls on in whichever node. */
export function escapeLeadingOpener(c: Check, texts: readonly TextNode[], inLine = false): boolean {
  if (texts.length === 0) return false
  const value = joinedValue(texts)
  for (let offset of inLine ? [...openerOffsets(value), ...lineOpenerOffsets(value)] : openerOffsets(value)) {
    let k = 0
    while (k < texts.length - 1 && offset >= texts[k]!.value.length) offset -= texts[k++]!.value.length
    if (!escapeAt(c, texts[k]!, offset)) continue
    // C2-W-088: the line kind is read from the first text of the line; a run split over nodes gives no kind.
    const escapes = k === 0 ? c.lineEscapes : c.ownEscapes
    escapes.set(texts[k]!, (escapes.get(texts[k]!) ?? new Set<number>()).add(offset))
    return true
  }
  return false
}

/** The line that starts at `nodes[from]` opened a block: escapes its opener (C2-W-090, C2-W-092). */
export function escapeLineStart(c: Check, nodes: readonly Node[], from: number, owner: Node): void {
  c.misaligned = true
  if (escapeLeadingLineMarkup(c, nodes, from, owner)) return
  const first = nodes[from]
  if (c.stageB && first !== undefined && escapeNestedLineStart(c, first)) return
  for (let at = from + 1; at < nodes.length && !isBreak(nodes[at]); at++) {
    const node = nodes[at]
    if (node?.type === 'text' && escapeAt(c, node, 0)) return
  }
  // The markup of the first node of the line reads as a block opener: its other spelling may not (C2-W-005).
  if (first !== undefined && hasOtherForm(c, first)) changeForm(c, first)
  else c.losses.push([first ?? owner, null])
}

/** Escape a block opener at the leading text or attribute lines of this tree line. */
function escapeLeadingLineMarkup(c: Check, nodes: readonly Node[], from: number, owner: Node): boolean {
  if (escapeAttributeLinesAbove(c, nodes, from, owner)) return true
  if (!escapeLeadingOpener(c, leadingTexts(nodes, from), owner.type === 'line')) return false
  // C2-W-088: a line opener of the paragraph reports its line kind on every line. A line that starts inside an
  // inline node takes its own escape; a later brace line is left to `dropTextBraceRepairs` (CC-3339).
  if (c.stageB && owner.type === 'paragraph' && nodes === childNodes(owner)) {
    const last = c.escapes.at(-1)
    if (last !== undefined && (from === 0 || last[0].value[last[1]] !== OPEN_BRACE)) c.constructs.add(last)
  }
  return true
}

/** A block opener can start in the first text inside an inline node on the line. */
function escapeNestedLineStart(c: Check, root: Node): boolean {
  const node = firstTextBelow(root)
  if (node === null) return false
  if (node === root) return escapeLeadingOpener(c, [node])
  // Comparison and opener lines both report the line: the backslash of the first report already repairs it.
  if (c.ownEscapes.has(node)) return true
  if (!escapeLeadingOpener(c, [node])) return false
  // C2-W-088: a construct on the opener of a tree node is that node, so its repair gives no kind.
  c.ownEscapes.set(node, new Set(c.lineEscapes.get(node)))
  return true
}

/**
 * C2-I-028: where every line of the block above `nodes[from]` is a whole attribute block, they read as attribute lines
 * and the line at `from` starts a block of its own; the first brace takes the backslash (C2-W-125 case one).
 */
export function escapeAttributeLinesAbove(c: Check, nodes: readonly Node[], from: number, owner: Node): boolean {
  const first = nodes[0]
  if (first?.type !== 'text' || from === 0 || !isBreak(nodes[from - 1]) ||
    childNodes(owner)[firstReadLine(childNodes(owner))] !== first) return false
  let line = ''
  for (let at = 0; at < from; at++) {
    const node = nodes[at]!
    if (isBreak(node)) {
      const text = line.replace(/[ \t]+$/u, '')
      if (!isAttributeLine(text, 0, text.length)) return false
      line = ''
    } else if (node.type === 'text') line += node.value
    else return false
  }
  return escapeAt(c, first, 0)
}

export function hasOtherForm(c: Check, node: Node): boolean {
  if ((c.w.forms.get(node) ?? 0) > 0 || c.respelled.has(node)) return false
  // C2-W-069: a pair braced for its content or place has no bare form; asking for one would only restart the rounds.
  if (node.type === 'emphasis' || node.type === 'strong') return !isBracedAnyway(c.w, node)
  if (node.type === 'comment') return true
  return recordedRaw(c.w, node) !== undefined
}

export const CR = 13

/** Whether `value` holds, from `at` on, spaces or tabs and then a CR. */
export function endsLineWithCr(value: string, at: number): boolean {
  let k = at
  while (value[k] === ' ' || value[k] === '\t') k++
  return value.charCodeAt(k) === CR
}

export { BRACKETED, CLOSING_MARKS }

/**
 * Asks for a backslash in `text` where its end reads on into the markup behind it: before a last
 * character that joins that markup, or else before its last opening brace, which may open a brace
 * form that takes the markup (C2-I-043).
 */
export function escapeEnd(c: Check, text: TextNode | null, braces: boolean, behind: string | null = null): boolean {
  if (text === null) return false
  const value = text.value
  const last = value[value.length - 1]
  if (last !== undefined && JOINING.includes(last) && (behind === null || joinsMarkup(last, behind)) &&
    escapeAt(c, text, value.length - 1)) return true
  return braces && escapeAt(c, text, value.lastIndexOf(OPEN_BRACE))
}

/**
 * Asks for a backslash before the first bare closing mark of `e` in its content, or before the first bracket in it.
 * C2-W-125, case five: of brackets, each bare `]` that closes no bare `[` of the content ends `e` early in turn, so all
 * of them take one in this round. Where there is none, each bare `[` that no `]` of the content closes takes the
 * closer behind the content, and those take it, where the parse holds no bracket construct of its own there; a
 * bracket pair of the content stays bare.
 */
export function escapeInContent(c: Check, e: Node): boolean {
  const mark = CLOSING_MARKS.get(e.type)
  if (mark === undefined || !('children' in e)) return false
  if (mark === BRACKET_CLOSE && (escapeLoneClosers(c, e) || (!readsBracketConstruct(c, e) && escapeUnclosedBrackets(c, e)))) return true
  if (mark !== BRACKET_CLOSE) return escapeCloser(c, e.children, 0, 0, mark)
  // C2-W-088: a bare blank label read as a link behind the content reports its own bracket, so no balanced pair asks.
  return !endsOnReadBlankLabel(c, e) && escapeVisibleBracket(c, e)
}

/** Whether `owner` holds only balanced brackets before the blank caret label at its end, and the parse reads a construct there. */
function endsOnReadBlankLabel(c: Check, owner: Node): boolean {
  if (!readsBracketConstruct(c, owner)) return false
  const open: [TextNode, number][] = []
  const closers = contentClosers(owner, () => true, c.w.attributeShields, null, open)
  return closers.every(([, , partner]) => partner !== null) && open.some(([text, at]) => endsInBlankLabel(owner, text, at))
}

function escapeVisibleBracket(c: Check, owner: Node): boolean {
  const open: [TextNode, number][] = []
  const inner: Node[] = []
  const bare = (node: TextNode, at: number): boolean => !isEscaped(c, node, at)
  for (const [node, at] of contentClosers(owner, bare, c.w.attributeShields, inner, open)) if (escapeCloserOf(c, [node, at])) return true
  if (open.some(([node, at]) => escapeAt(c, node, at))) return true
  return inner.some(child => escapeVisibleBracket(c, child))
}

export function escapeLoneClosers(c: Check, e: Node): boolean {
  let asked = false
  for (const [text, at, partner] of contentClosers(e, (node, offset) => !isEscaped(c, node, offset), c.w.attributeShields, null)) {
    if (partner === null) asked = escapeAt(c, text, at) || asked
  }
  return asked
}

/**
 * The bare `]` in the content of `owner`, a bracketed node, each with the bare `[` of that content it closes, or
 * null. A bracketed node inside has its own content: it is skipped, or pushed to `inner` where that is given.
 */
export function contentClosers(owner: Node, bare: (node: TextNode, at: number) => boolean, shields: boolean,
  inner: Node[] | null, open: [TextNode, number][] = []): Closer[] {
  const run = new BracketRun(bare, open, owner, shields)
  const pending: (Node | null)[] = [...run.sequence(pairChildren(childNodes(owner)))].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node === null) run.finish()
    else if (node.type === 'text') run.add(node)
    else {
      run.finish()
      if (BRACKETED.has(node.type)) inner?.push(node)
      else {
        const children = run.sequence(pairChildren(bracketChildren(node)))
        if (children.length) pending.push(null)
        pushReversed(pending, children)
      }
    }
  }
  return run.finish()
}
/** Whether the text before `es[i]` ends in a character that reads on into the markup of `es[i]` (C2-W-125). */
export function joinsNext(es: readonly Node[], i: number): boolean {
  const value = i > 0 ? lastText(es[i - 1])?.value ?? '' : ''
  return value !== '' && JOINING.includes(value[value.length - 1]!)
}

/**
 * C2-W-125: a closer, or a lone bracket, of the node around `e` stands in the content of `e` and ended
 * that node early, as a `]` inside emphasis inside an inline footnote. Its first one takes the backslash.
 */
export function escapeOwnerMark(c: Check, e: Node): boolean {
  const mark = c.owner === null ? undefined : CLOSING_MARKS.get(c.owner.type)
  if (mark === undefined || !('children' in e)) return false
  if (mark === BRACKET_CLOSE && BRACKETED.has(c.owner!.type)) return false
  // C2-W-069, C2-W-093: a paired owner whose delimiter pairs in the content takes the braced form, as in `closedEarly`.
  if (isPaired(c.owner!) && hasOtherForm(c, c.owner!) && textsBelow(e).some((text) => holdsPairingMark(text.value, mark))) {
    changeForm(c, c.owner!)
    return true
  }
  if (mark !== BRACKET_CLOSE) return escapeCloser(c, e.children, 0, 0, mark)
  return escapeVisibleBracket(c, e)
}

/**
 * C2-W-125, case five: the bare `]` below `e` that close no bare `[` of the content of the bracketed node around `e`,
 * or else the bare `[` below `e` that no `]` of that content closes. A bracket pair of the content reads as text and
 * stays bare. Like `escapeLoneBracket` it is no trial: the round behind it can still fail on a bracket it fixes later.
 */
export function escapeOwnerBrackets(c: Check, es: readonly Node[], i: number): boolean {
  const owner = c.owner
  const e = es[i]!
  if (owner === null || !BRACKETED.has(owner.type) || writtenInlines(e).length === 0) return false
  const below = new Set(textsBelow(e, writtenInlines))
  const open: [TextNode, number][] = []
  let asked = false
  for (const [text, at, partner] of contentClosers(owner, (node, i) => !isEscaped(c, node, i), c.w.attributeShields, null, open)) {
    if (partner === null && below.has(text)) asked = escapeBracket(c, text, at) || asked
  }
  for (const [text, at] of asked ? [] : open) if (below.has(text)) asked = escapeBracket(c, text, at) || asked
  return asked
}

/** Asks for the escape that keeps the text before `es[i]` from reading on into its opening markup. */
export function escapeBefore(c: Check, es: readonly Node[], i: number): boolean {
  const before = i > 0 ? lastText(es[i - 1]) : null
  return escapeEnd(c, before, true) || escapeNameSigil(c, before, es[i]!) || escapeBeforeExtension(c, es, i)
}

/** C2-I-129: the literal colon before an extension must be escaped so that the extension still forms. */
export function escapeBeforeExtension(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]!
  if (e.type !== 'inline_extension' || !writeInlines(c.w, [e], c.flags).startsWith(EXTENSION_MARK)) return false
  let at = i - 1
  while (at >= 0) {
    const node = es[at]!
    if (node.type !== 'comment' || node.form !== 'braced') break
    at--
  }
  const text = at >= 0 ? lastText(es[at]) : null
  return text?.value.endsWith(EXTENSION_MARK) === true && escapeAt(c, text, text.value.length - 1)
}

/** C2-W-125, case three: the sigil `:name` glued before the bracket of `e` reads it as an extension, so its colon takes the backslash. */
export function escapeNameSigil(c: Check, text: TextNode | null, e: Node): boolean {
  if (text === null || !writeInlines(c.w, [e], c.flags).startsWith(BRACKET_OPEN)) return false
  const value = text.value
  if (invalidExtensionEnd(value.charCodeAt(value.length - 1))) return false
  let start = value.length
  while (start > 0 && isExtensionNameChar(value.charCodeAt(start - 1))) start--
  // C2-I-094: the name starts with a letter or `_`.
  while (start < value.length && !isExtensionStart(value.charCodeAt(start))) start++
  return start < value.length && value[start - 1] === EXTENSION_MARK && !blocksExtension(value.charCodeAt(start - 2)) &&
    escapeAt(c, text, start - 1)
}

/**
 * C2-W-099, C2-W-093: a content that starts with the mark of its own opener continues the run of
 * that mark, as `{-` and a hyphen read as a dash, so the first character of the content takes the backslash.
 */
export function escapeContentStart(c: Check, e: Node): boolean {
  const mark = CLOSING_MARKS.get(e.type)
  const first = 'children' in e ? e.children[0] : undefined
  return mark !== undefined && mark !== BRACKET_CLOSE && first?.type === 'text' && first.value.startsWith(mark) && escapeAt(c, first, 0)
}

/** An opener in superscript text mixed with other content can take the wrapper's closer. */
export function escapeContentOpener(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]!
  if (e.type !== 'superscript') return false
  const mark = CLOSING_MARKS.get(e.type)
  if (mark === undefined || !('children' in e)) return false
  let found = false
  for (const child of e.children) {
    // A run made entirely of openers follows the ordinary repair and budget rule.
    if (child.type !== 'text' || !NON_BRACE_OR_CARET.test(child.value)) continue
    for (let at = child.value.indexOf(`${OPEN_BRACE}${mark}`); at >= 0; at = child.value.indexOf(`${OPEN_BRACE}${mark}`, at + 1)) {
      found = escapeAt(c, child, at) || found
    }
  }
  return found
}

export function escapeFootnoteBrace(c: Check, e: Node): boolean {
  if (e.type !== 'inline_footnote') return false
  const first = e.children[0]
  const last = e.children.at(-1)
  if (first?.type !== 'text' || last?.type !== 'comment' || last.form !== 'line') return false
  if (!e.children.some((node) => node.type === 'strong' || node.type === 'emphasis')) return false
  const brace = first.value.search(BRACED_PAIR)
  return brace >= 0 && escapeAt(c, first, brace)
}

/**
 * Asks for the escape of the first character of the text behind `es[i]`, which can read on into its
 * markup: a name character behind a mention or a tag, a mark behind a closing mark, or the neighbor
 * that decides a smart punctuation mark (C2-I-104, C2-W-125).
 */
export function escapeAfter(c: Check, es: readonly Node[], i: number): boolean {
  const next = textAt(es, i + 1)
  if (next === null || !escapeAt(c, next, 0)) return false
  // Stage B drops these when the bare parse reports a kind, whose bulk escape repairs the node (carve#7701).
  const placed = c.escapes.at(-1)
  const node = es[i]
  if (placed !== undefined && node !== undefined) c.behind.set(placed, node)
  return true
}

/** Asks for the escape that keeps the end of the content of `es[i]` from reading on into its closing markup. */
export function escapeInside(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]
  if (e === undefined || !('children' in e)) return false
  return escapeEnd(c, lastText(e), true, closerOf(c.w, e, c.flags))
}

/** C2-W-125, case five: a closer in content precedes a brace that follows the node. */
export function escapeCloserBeforeBrace(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]
  const next = es[i + 1]
  if (e === undefined || next?.type !== 'text' || !next.value.startsWith(CLOSE_BRACE)) return false
  if (lastText(e)?.value.includes(OPEN_BRACE) !== true) return false
  return escapeInContent(c, e)
}

/**
 * The node `es[i]` did not read back. The ways to make it form are tried one per round: an escape
 * before it, an escape at the end of its content, then its other spelling without those escapes,
 * then the escapes again, then an escape of its closing mark in its content. An escape that did
 * not help is taken back (C2-W-088).
 */
export function respell(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]!
  if (c.stageB) return tableRepair(c, es, i)
  // A node that the writer reported as lost when it wrote it reads back as something else, and nothing repairs that.
  // Nor does any spelling of a node whose lost break left a blank line in it (C2-W-124).
  if (c.w.lost.has(e) || holdsLostBreak(c, e)) return false
  // Its escapes would only serve a node around it, and none can form; each level probed its subtree (carve#6543).
  if (noneForms(c, e)) {
    c.losses.push([e, null])
    return false
  }
  const attempt = c.w.attempts.get(e) ?? { step: 0, escapes: [] }
  c.w.attempts.set(e, attempt)
  const before = c.escapes.length
  while (attempt.step < RESPELL_STEPS.length) {
    const step = RESPELL_STEPS[attempt.step++]!
    if (!step(c, es, i, attempt)) continue
    for (let at = before; at < c.escapes.length; at++) {
      attempt.escapes.push(c.escapes[at]!)
      if (isTrial(c, step, c.escapes[at]!)) addTrial(c, step, c.escapes[at]!)
    }
    // A deferred escape can leave another opener for the next round.
    if (step === escapeContentOpener) attempt.step--
    return true
  }
  c.losses.push([e, null])
  return false
}

export type RespellStep = (c: Check, es: readonly Node[], i: number, attempt: Attempt) => boolean

/** Records the escape a step asked for as a trial, with what the round needs to know of it. */
export function addTrial(c: Check, step: RespellStep, escape: [TextNode, number]): void {
  c.trials.push(escape)
  if (step === contentStart) c.leadTrials.add(escape)
  if (stopsCodeSpan(step, escape)) c.codeTrials.add(escape)
}

/** The other spelling of `es[i]`, without the escapes the steps before asked for. */
export function otherForm(c: Check, es: readonly Node[], i: number, attempt: Attempt): boolean {
  for (const escape of attempt.escapes) {
    c.retracted.push(escape)
    mark(c, escape[0], escape[1], false)
  }
  attempt.escapes = []
  changeForm(c, es[i]!)
  return true
}

/** Whether the escape a step asked for is a C2-W-125 trial, which the round tests on its own and which gives no kind. */
export function isTrial(c: Check, step: RespellStep, escape: [TextNode, number]): boolean {
  return step !== escapeLoneBracket && step !== escapeOwnerBrackets && !c.reported.has(escape)
}

/**
 * C2-W-088: a backtick that a probe of the content escapes can open a code span the tree does not hold. Where the
 * trial shows the escape is asked, the parse holds that span, which reports the backtick kind; C2-W-125 covers only
 * a character that opens nothing.
 */
export function stopsCodeSpan(step: RespellStep, [node, at]: [TextNode, number]): boolean {
  return (step === acrossCloserStep || step === contentConstruct || step === escapeInside) && node.value[at] === CODE_MARK
}

export const contentConstruct: RespellStep = (c, es, i) => escapeContentConstruct(c, es[i]!)
export const contentStart: RespellStep = (c, es, i) => escapeContentStart(c, es[i]!)
export const braceAtContentEnd: RespellStep = (c, es, i) => {
  const node = es[i]!
  // Case one leads only when this parse formed no node of this kind. Otherwise the
  // construct that did form is reported by the kind round before a trial is made.
  return c.parsed.every((candidate) => candidate.type === 'text') && escapeOpeningBrace(c, node)
}
export const contentBraceBeforeStart: RespellStep = (c, es, i) => {
  const node = es[i]!
  const mark = CLOSING_MARKS.get(node.type)
  const first = childNodes(node)[0]
  // C2-W-125: case one precedes the content-start trial where both could form this node.
  return mark !== undefined && first?.type === 'text' && first.value.startsWith(mark) &&
    escapeOpeningBrace(c, node)
}

// C2-W-088: the leftmost construct takes the backslash first, so a construct inside the content is
// escaped before the end of the content and the text behind the node.
const acrossCloserStep: RespellStep = (c, es, i) => escapeAcrossCloser(c, es, i)

export const RESPELL_STEPS: readonly RespellStep[] = [
  braceAtContentEnd,
  escapeBefore,
  (c, es, i, attempt) => markAtContentEdge(c, es[i]!) && otherForm(c, es, i, attempt),
  contentBraceBeforeStart,
  contentStart,
  (c, es, i) => escapeFootnoteBrace(c, es[i]!),
  contentConstruct,
  escapeContentOpener,
  acrossCloserStep,
  escapeInside,
  escapeCloserBeforeBrace,
  // C2-W-125: case five precedes case six, so a lone `[` of the content is escaped before the text behind the node.
  (c, es, i) => !readsOtherBracketConstruct(c, es, i) && escapeUnclosedBrackets(c, es[i]!),
  escapeAfter,
  (c, es, i) => escapeContentLine(c, es[i]!),
  escapeOwnerBrackets,
  (c, es, i) => escapeOwnerMark(c, es[i]!),
  (c, es, i, attempt) => hasOtherForm(c, es[i]!) && otherForm(c, es, i, attempt),
  escapeBefore,
  escapeInside,
  (c, es, i) => escapeInContent(c, es[i]!),
  escapeLoneBracket,
  (c, es, i) => escapeTextNote(c, es, i),
  (c, es, i) => escapeKeyCaret(c, es[i]!),
  (c, es, i, attempt) => inContentAlone(c, es, i, attempt),
  (c, es, i) => escapeNoteCaret(c, es[i]!),
  (c, es, i) => escapeAttributeKey(c, es, i),
]

/**
 * C2-W-125, case nine: the braced opener of `es[i]` reads as the key of a valid attribute block (C2-I-043). A key that
 * starts with `_` is valid only with a value (C2-I-031), so the `=` behind the key characters of the content takes the
 * backslash: an underline of `=.` is `{_\=._}`, of `a-b=c` is `{_a-b\=c_}`.
 */
export function escapeAttributeKey(c: Check, es: readonly Node[], i: number): boolean {
  const first = childNodes(es[i]!)[0]
  if (first?.type !== 'text') return false
  const equals = classRunEnd(first.value, 0, first.value.length, CLASS_KEY_REST)
  if (first.value[equals] !== ATTR_EQUALS) return false
  const text = writeInlines(c.w, es.slice(i), c.flags)
  if (text[0] !== OPEN_BRACE || readAttributeBlock(text, 0, text.length, emptyMemo(), null) < 0) return false
  return escapeAt(c, first, equals)
}

/**
 * C2-W-125: the backslash of a closer in the content is taken back on its own, without the earlier trials for the
 * same node, which can be the ones that keep it from forming (a trailing caret of the span text `][^`).
 */
export function inContentAlone(c: Check, es: readonly Node[], i: number, attempt: Attempt): boolean {
  if (attempt.escapes.length < 2) return false
  for (const escape of attempt.escapes) {
    c.retracted.push(escape)
    mark(c, escape[0], escape[1], false)
  }
  attempt.escapes = []
  escapeInContent(c, es[i]!)
  return true
}

/**
 * C2-W-125, case five: the leading caret of a reference whose key is its content is written bare (write-inline.ts), and
 * takes the backslash only where the bare caret keeps the link from forming.
 */
export function escapeKeyCaret(c: Check, e: Node): boolean {
  if (e.type !== 'link' || (c.flags & IN_NOTE) !== 0 || !keyIsContent(e)) return false
  const first = e.children[0]
  return first?.type === 'text' && first.value.startsWith(LABEL_MARK) && !isEscaped(c, first, 0) && escapeAt(c, first, 0)
}

/**
 * C2-I-089, C2-W-125, case five: link or span text in a note is written with its leading caret bare, which holds there
 * only while the note closes. Where the note did not form, that caret pair kept it open, so each such caret is tried.
 */
export function escapeNoteCaret(c: Check, e: Node): boolean {
  if (e.type !== 'inline_footnote') return false
  let asked = false
  for (const child of e.children) {
    const first = 'children' in child ? child.children[0] : undefined
    if (leadingCaret(child) && first?.type === 'text' && !isEscaped(c, first, 0)) asked = escapeAt(c, first, 0) || asked
  }
  return asked
}

/**
 * C2-I-089, C2-W-125: a `^[` of text before `es[i]` that reads as a note closing only through a caret pair in it is
 * text, and its caret pairs are ordinary brackets, so a node of the tree in its span does not form. Its bracket takes
 * the backslash (C2-W-090).
 */
export function escapeTextNote(c: Check, es: readonly Node[], i: number): boolean {
  // Escaping one opener can make the next `^[` such a note, so each `^[` of text before the node takes one.
  const prior = c.noteScan
  const from = prior?.nodes === es && prior.end <= i && prior.retracted === c.retracted.length ? prior.end : 0
  let asked = false
  for (let j = from; j < i; j++) {
    const text = es[j]!
    if (text.type !== 'text') continue
    for (let at = text.value.indexOf(NOTE_OPEN); at >= 0; at = text.value.indexOf(NOTE_OPEN, at + 1)) {
      if (!isEscaped(c, text, at) && !isEscaped(c, text, at + 1)) asked = escapeAt(c, text, at + 1) || asked
    }
  }
  c.noteScan = { nodes: es, end: i, retracted: c.retracted.length }
  return asked
}

/**
 * C2-W-125: a lone bracket in the content of an inline footnote or extension, where its closer was not asked for.
 * The clause places it for the node that did not form, so it is no trial: the test of a trial takes
 * out the escapes behind it, which this one may need.
 */
export function escapeLoneBracket(c: Check, es: readonly Node[], i: number): boolean {
  const e = es[i]!
  if ((e.type !== 'inline_footnote' && e.type !== 'inline_extension') || !('children' in e)) return false
  const open = unclosedOpeners(c, e)
  let asked = false
  // C2-W-088: where the parse holds no construct of its own there, the backslash is one of C2-W-125 and gives no kind.
  const kindless = !readsBracketConstruct(c, e)
  for (const [text, at] of open) asked = (kindless ? escapeBracket(c, text, at) : escapeAt(c, text, at)) || asked
  return asked || escapeMark(c, e.children as Node[], 0, 0, BRACKET_OPEN)
}

export function escapeUnclosedOpeners(c: Check, e: Node): boolean {
  let asked = false
  for (const [text, at] of unclosedOpeners(c, e)) asked = escapeAt(c, text, at) || asked
  return asked
}

/** Each bracket of the content of `e` that no later `]` of it closes. */
export function unclosedOpeners(c: Check, e: Node): [TextNode, number][] {
  const open: [TextNode, number][] = []
  for (const text of textsBelow(e)) {
    for (let at = 0; at < text.value.length; at++) {
      const char = text.value[at]
      if (!isBracketMark(char) || isEscaped(c, text, at)) continue
      if (char === BRACKET_OPEN) open.push([text, at])
      else open.pop()
    }
  }
  return open
}

/** C2-W-125 case five: brackets inside a note that would take its own closer. */
export function earlyLoneNoteBrackets(w: Writer, roots: readonly Node[]): [TextNode, number][] {
  const check = createCheck(w)
  const found: [TextNode, number][] = []
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'inline_footnote') pushAll(found, earlyNoteOpeners(check, node))
    const children = childNodes(node)
    priorNoteOpeners(check, children, found)
    pushAll(pending, children)
  }
  return found
}

/**
 * C2-W-125 case eight: a text `^[` stays bare before a later link whose text is a caret, so the `]` that closed it early
 * takes the backslash before the first write. Only the first such link behind the closers keeps its caret bare, since a
 * later bare caret could close a caret pair with it; not a collapsed or shortcut reference, which spells its caret
 * through its key, nor a reference written as authored (C2-W-075). Another node between leaves the case to the rounds.
 */
export function earlyTextNoteClosers(roots: readonly Node[], w?: TextNoteWriter,
  allPairs = false): [TextNode, number][] {
  const found: [TextNode, number][] = []
  const pending = [...roots]
  const inNote = new Set<Node>()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    // C2-I-089: a caret bracket inside an inline footnote is text, so no note is pending there.
    const note = node.type === 'inline_footnote' || inNote.has(node)
    if (note) for (const child of children) inNote.add(child)
    scanTextNoteClosers(w, children, found, allPairs, !note)
    pushAll(pending, children)
  }
  return found
}

/** Look through precisely the wrappers that the note scanner enters. */
export function containsCaretLabel(node: Node): boolean {
  if ((node.type === 'link' || node.type === 'span') && caretText(node)) return true
  if (node.type === 'inline_extension' && writesFallback(node)) return (node.fallback ?? node.children).some(containsCaretLabel)
  return (node.type === 'emphasis' || node.type === 'strong' || node.type === 'span' || node.type === 'small_caps') &&
    node.children.some(containsCaretLabel)
}

export function scanTextNoteClosers(w: TextNoteWriter | undefined, children: readonly Node[], found: [TextNode, number][] | null,
  allPairs: boolean, late = true): void {
  const memo = w === undefined ? new CaretPairMemo([], () => false) : w.caretPairs
  const holds = (child: Node): boolean => holdsCaretPair(memo, child)
  const pairs: CaretPairs = { records: (child) => child.type === 'link' && (allPairs ? holds(child) : caretText(child)), holds, late }
  if (!children.some(allPairs ? holds : containsCaretLabel)) return
  const scan: TextNoteScan = { crossed: false, nested: false, label: null, blanks: 0, depth: 0,
    closers: [], inherited: false, outside: 0, caret: false, reconsider: false, masked: false,
    notes: 0, unclosed: 0, waiting: false, behind: null, deferred: false }
  scanNoteSequence(w, children, scan, found, pairs)
}

function scanNoteSequence(w: TextNoteWriter | undefined, nodes: readonly Node[], scan: TextNoteScan, found: [TextNode, number][] | null,
  pairs: CaretPairs): void {
  const children = pairChildren(nodes)
  scan.caret = false
  scan.label = null
  for (const [child, value] of noteFragments(children, scan, w)) {
    if (child.type === 'text') {
      if (found !== null) lateClosers(child, value, scan, found)
      scanTextNote(child, scan, value)
    } else scanTextNoteChild(w, child, scan, found, pairs)
  }
  scan.caret = false
}

const NOTE_WRAPPERS: ReadonlySet<Node['type']> = new Set(['strong', 'emphasis', 'span'])

/** A transparent inline node does not end a text-note opener before a later caret pair. */
function scanTextNoteChild(w: TextNoteWriter | undefined, child: Node, scan: TextNoteScan, found: [TextNode, number][] | null,
  pairs: CaretPairs): void {
  enterNoteChild(scan, child)
  reserveCaret(scan, child, w?.caseEightLinks)
  if (found !== null || (scan.reconsider && scan.closers.length === 0)) w?.caseEightLinks.delete(child)
  const recorded = recordCaret(w, child, scan, found, pairs)
  // The rounds decide the text behind a second caret pair.
  if (!recorded && pairs.holds(child)) scan.behind = null
  // C2-I-087, C2-I-089: a nested label cannot repair an outer opener.
  if (!recorded && NOTE_WRAPPERS.has(child.type)) {
    return nestNote(scan, () => { scanNoteSequence(w, childNodes(child), scan, found, pairs) })
  }
  scan.caret = false
  if (child.type === 'code' || isBreak(child)) crossNoteBoundary(scan)
  else if (recorded || !keepsNotePending(scan, child, pairs)) {
    scan.closers = []
    scan.outside = scan.depth = scan.blanks = 0
    scan.waiting = false
  }
}

/** Whether a node that took no closers leaves the note pending. A link that no note lets form does: its caret takes a backslash. */
function keepsNotePending(scan: TextNoteScan, child: Node, pairs: CaretPairs): boolean {
  if (scan.nested && child.type !== 'inline_footnote') return true
  if (scan.closers.length > 0 && leadingCaret(child) && !pairs.holds(child)) scan.waiting = true
  return scan.waiting && (child.type === 'link' || child.type === 'span')
}

function recordCaret(w: TextNoteWriter | undefined, child: Node, scan: TextNoteScan, found: [TextNode, number][] | null,
  pairs: CaretPairs): boolean {
  if ((child.type === 'link' || child.type === 'span') && w?.bareCarets !== false && pendingCaret(child, scan)) {
    delete scan.bare
    if (child.type === 'span' || keepCaret(w, child)) {
      scan.bare = child
      w?.caseEightLinks.add(child)
    }
    return true
  }
  if (child.type !== 'link' || !pairs.records(child) || scan.closers.length <= scan.outside) return false
  if (found !== null) takeClosers(w, child, scan, found, pairs.late)
  return true
}

function takeClosers(w: TextNoteWriter | undefined, link: LinkNode, scan: TextNoteScan, found: [TextNode, number][], late: boolean): void {
  pushAll(found, scan.closers.slice(scan.outside))
  passCaretPair(scan, late && w?.caretPairs !== null)
  if (keepCaret(w, link)) w?.caseEightLinks.add(link)
}

/** C2-I-089: an unfinished note can let a literal caret label form without a repair. */
function pendingCaret(child: LinkNode | SpanNode, scan: TextNoteScan): boolean {
  return scan.depth === 1 && (!(scan.nested || scan.crossed) || scan.blanks === 0) && scan.closers.length === 0 && caretText(child)
}

export function priorNoteOpeners(check: Check, children: readonly Node[], found: [TextNode, number][]): void {
  const open: [TextNode, number][] = []
  for (const child of children) {
    if (child.type === 'text') {
      for (let at = 0; at < child.value.length; at++) {
        if (child.value.startsWith(NOTE_OPEN, at)) { open.push([child, at + 1]); at++ }
        else if (child.value[at] === BRACKET_CLOSE && open.length > 0) open.pop()
      }
    } else if (child.type === 'inline_footnote' && earlyNoteOpeners(check, child).length > 0) {
      pushAll(found, open)
    }
  }
}

/** Inside a note, these caret pairs are literal text and cannot open another note. */
export function earlyNoteOpeners(check: Check, node: Node): [TextNode, number][] {
  if (node.type !== 'inline_footnote' || !node.children.every((child) => child.type === 'text') ||
    !node.children.some((child) => child.type === 'text' && child.value.includes(NOTE_OPEN))) return []
  const open = unclosedOpeners(check, node)
  const first = open[0]
  if (first === undefined) return []
  let before = ''
  for (const child of node.children) {
    if (child.type !== 'text') continue
    before += child === first[0] ? child.value.slice(0, first[1]) : child.value
    if (child === first[0]) break
  }
  // A completed pair before the lone opener can have reported the `[` kind in the bare round.
  return before.includes(BRACKET_CLOSE) ? [] : open
}

/** The flags the content of `e` is written with. */
export function contentFlags(c: Check, e: Node): number {
  return (c.flags & ~AT_PAIRED_END) | contentFlag(e.type)
}

// The content of a note is written with IN_NOTE (write-inline.ts); a spelling without it escapes a leading caret of a link.
export function contentFlag(type: string): number {
  return type === 'emphasis' ? IN_EMPHASIS | AT_PAIRED_END : type === 'strong' ? IN_STRONG | AT_PAIRED_END : type === 'link' ? IN_BRACKET :
    type === 'inline_footnote' ? IN_NOTE : 0
}
