// The escaping test of the writer (C2-W-088 to C2-W-091): the written blocks are parsed again
// and compared with the tree they were written from. Where the parse reads a construct that the
// tree does not hold, the opener of that construct takes a backslash; where a construct of the
// tree did not form, it takes its other spelling (C2-W-005). What neither repairs is a loss.
import {
  afterBlankCrLines, type AlignedBlocks, firstReadLine, isBlankCrParagraph, loseBlankCrLines, withoutBlankParagraphs,
} from './write-check-cr-lines.ts'
import { BARE_DIV_LINE, BRACKET_CLOSE, BRACKET_OPEN, CODE_LIKE, MARK, NOTE_PREFIX, OPEN_BRACE, REPAIR_MARKS } from './write-tables.ts'
import { bracketChildren } from './write-bracket-run.ts'
export { contentClosers } from './write-bracket-run.ts'
import { escapeUnclosedBrackets } from './write-check-brackets.ts'
import { pushAll } from './arrays.ts'
import {
  captionedFence, captionOf, childNodes, withoutCaption, writtenCaption,
  isBreak, isInlineParent, isRecord, type Node, type TableNode, type TableRowNode,
  type TextNode, titleOf,
} from './ast.ts'
import { coreOfSource } from './write-extension-source.ts'
import { treesEqual } from './ast-json.ts'
import { SpelledCells } from './table-grid.ts'
import { stringOffsetOfByte, utf8Length } from './positions.ts'
import { joinsNextCode } from './write-code-span.ts'
import { AT_PAIRED_END, IN_CELL, withoutLostCrs, writeInline, writeInlines } from './write-inline.ts'
import { withCellSpaces } from './write-check-cells.ts'
import { isLostWhole, type Writer } from './write-state.ts'
import { titleQuotes } from './write-attributes.ts'
import { isAttributeLine } from './lines.ts'
import { parseChunk } from './write-readback.ts'
export {
  CACHED_SOURCE, parseChunk, readbackParse, chargeReadback, chargeParse, parseWritten, exhausted, readbackAhead,
} from './write-readback.ts'
import { type Check, changes, createCheck, standIn } from './write-check-state.ts'
import { comparePlaced, holdsBlankLine, resumeByPlace } from './write-check-placed.ts'
import { holdsUnknownForm, readBlocks } from './write-check-unopened.ts'
export { type Check, createCheck } from './write-check-state.ts'

import { differingFields, changeForm, escapeAt } from './write-compare-values.ts'
export { isEscaped, escapeAt } from './write-compare-values.ts'
import {
  alignedBlockEnd, interruptedInline, repairOpenedLine, escapeAttributeLines, resumeEndedLeaf, resumeLeafLine,
} from './write-check-stageb.ts'
export { repairBracketContent, repairNestedClosers } from './write-check-stageb.ts'

import {
  contentFlag, contentFlags, hasOtherForm, endsLineWithCr, escapeLineStart,
} from './write-check-openers.ts'
export {
  openerOffsets, CLOSING_MARKS, BRACKETED, earlyLoneNoteBrackets, earlyTextNoteClosers,
} from './write-check-openers.ts'

import { ITEM_BREAKERS } from './write-plan.ts'
import { stepOverCommentedBreak, stepOverLostText } from './write-check-lost.ts'
export { escapeContentConstruct, escapeAcrossCloser } from './write-probes.ts'

import { isLeafBlock, reportUnheld } from './write-block-openers.ts'
export { hasOpenerShape, isPending, escapeOpeners } from './write-block-openers.ts'
import { readFrom } from './write-block-openers.ts'
export {
  simpleSpanForest, extendChains, holdsPairingMark, closerOf, noneForms,
  escapeContentLine, unformable, mayCross, MAX_ACROSS, outerInlines, aroundMarks, reportOpeners,
} from './write-check-forest.ts'

import {
  type Cursor, isBlank, matchText, matchNode, isPaired,
} from './write-inline-compare.ts'
export {
  isPaired, escapeCloser, escapeMark, markAtContentEdge, escapeOpeningBrace, escapeCappedRun,
  endsOnReadBlankLabel, readsBracketConstruct, readsOtherBracketConstruct,
} from './write-inline-compare.ts'
export { textAt } from './write-inline-compare.ts'

/**
 * C2-W-117, C2-W-124: the span `a` read on past the spelling of `e` to a later closing run. Every sibling whose
 * spelling starts before that closer is part of `a` and is lost. What the last one leaves behind the closer is read
 * on: where it opens another span, that span takes the siblings that start before its own end, by the same rule.
 */
export function stepOverAbsorbed(c: Check, e: Node, es: readonly Node[], as: readonly Node[], a: Node, at: Cursor): boolean {
  let end = a.pos?.endOffset
  if (end === undefined) return true
  const own = spelling(c, [e])
  // Container prefixes on later lines would stand between the offsets.
  if (own.includes('\n')) return true
  return loseInto(c, es, as, at, { offset: a.pos!.startOffset + utf8Length(own), start: 0, spelled: '' }, end)
}

/**
 * C2-W-117, C2-W-124: the verbatim node `e` read back as no node of its kind, and a span of the parse that starts
 * inside its spelling reads on past it. That span takes the siblings that start before its end, as above.
 */
export function stepOverLost(c: Check, e: Node, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  if (!CODE_LIKE.has(e.type) || at.anchor !== at.i) return false
  const own = spelling(c, [e])
  if (own.includes('\n')) return false
  // The anchor is where a parse node starts, which a sibling read on before it may have moved off `e`.
  if (!spelledAt(c, at.anchorByte, own)) return false
  const offset = at.anchorByte + utf8Length(own)
  let j = at.j
  while ((as[j]?.pos?.endOffset ?? Infinity) <= offset) j++
  const reader = as[j]
  const from = reader?.pos?.startOffset ?? offset
  // A span that starts where `e` starts is `e` read with another closer (C2-W-112), not a span inside it.
  if (from <= at.anchorByte || from >= offset || !CODE_LIKE.has(reader!.type)) return false
  at.i++
  at.j = j + 1
  at.aj = 0
  return loseInto(c, es, as, at, { offset, start: 0, spelled: '' }, reader!.pos!.endOffset)
}

/** Whether the written group holds `spelled` at the byte `offset`. */
function spelledAt(c: Check, offset: number, spelled: string): boolean {
  if (c.source === null) return false
  const bytes = c.bytes ??= ENCODER.encode(c.source)
  const want = ENCODER.encode(spelled)
  if (offset + want.length > bytes.length) return false
  return want.every((byte, k) => bytes[offset + k] === byte)
}

const ENCODER = new TextEncoder()

function loseInto(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, taken: Taken, end: number): boolean {
  for (;;) {
    loseBefore(c, es, at, taken, end)
    if (taken.offset < end) return false
    const next = leftoverNode(as, at, taken.offset)
    if (next === null) return true
    if (next.type === 'text') return stepIntoLeftover(at, next, leftover(taken, next.pos!.startOffset), taken.offset)
    end = next.pos!.endOffset
    at.j++
  }
}

/** The parse node that starts inside the leftover of the last lost node and runs on past it, or null. */
function leftoverNode(as: readonly Node[], at: Cursor, offset: number): Node | null {
  // The parse nodes that lie inside the leftover belong to the lost node.
  while ((as[at.j]?.pos?.endOffset ?? Infinity) <= offset) at.j++
  const from = as[at.j]?.pos?.startOffset
  return from !== undefined && from < offset ? as[at.j]! : null
}

/** The spelling of the last lost node from the byte `from` on. */
function leftover(taken: Taken, from: number): string {
  return taken.spelled.slice(stringOffsetOfByte(taken.spelled, from - taken.start))
}

/** Where the siblings taken so far end, and the spelling and start of the last of them. */
interface Taken {
  offset: number
  start: number
  spelled: string
}

/** Loses the siblings from the cursor on whose spelling starts before `end`. */
function loseBefore(c: Check, es: readonly Node[], at: Cursor, taken: Taken, end: number): void {
  while (taken.offset < end && at.i < es.length && !isBreak(es[at.i])) {
    const to = gluedEnd(es, at.i)
    taken.spelled = spelling(c, es.slice(at.i, to))
    taken.start = taken.offset
    taken.offset += utf8Length(taken.spelled)
    loseTaken(c, es, at, to)
  }
}

/** C2-W-112: the end of the part that starts at `from`, where code spans glued to each other are written as one. */
function gluedEnd(es: readonly Node[], from: number): number {
  let to = from + 1
  while (joinsNextCode(es, to - 1)) to++
  return to
}

function loseTaken(c: Check, es: readonly Node[], at: Cursor, to: number): void {
  for (; at.i < to; at.i++) c.losses.push([es[at.i]!, es[at.i]!.type === 'text' ? 'value' : null])
}

/** The parsed text `text` starts with `tail`, the end of a lost node; the comparison goes on behind it. */
function stepIntoLeftover(at: Cursor, text: TextNode, tail: string, offset: number): boolean {
  if (!text.value.startsWith(tail)) return false
  // The next sibling starts where the lost one ends, inside the parsed text.
  at.anchor = at.i
  at.anchorByte = offset
  at.aj = tail.length
  if (at.aj === text.value.length) {
    at.j++
    at.aj = 0
  }
  return true
}

export function repairCommentCloser(c: Check, es: readonly Node[], at: number, expected: Node, actual: Node): void {
  if (expected.type !== 'comment' || actual.type !== 'comment' || expected.form !== 'line') return
  if (!expected.value.includes(BRACKET_CLOSE) && actual.value.includes(BRACKET_CLOSE)) {
    if (!repairBracketBeforeComment(c, es, at)) repairBraceBeforeComment(c, es, at)
    return
  }
  if (!expected.value.includes(BRACKET_CLOSE) || actual.value.includes(BRACKET_CLOSE)) return
  const before = es[at - 1]
  if (before?.type !== 'text') return
  for (const bracket of bracketsBeforeComment(before.value)) if (escapeAt(c, before, bracket)) return
}

/** The adjacent open braces remain text when the final bracket or caret keeps the comment inside its bracket. */
function repairBracketBeforeComment(c: Check, es: readonly Node[], at: number): boolean {
  const before = es[at - 1]
  if (before?.type !== 'text' || !before.value.includes(BRACKET_OPEN + '{*{*')) return false
  if (before.value.slice(before.value.lastIndexOf(BRACKET_OPEN)).includes(OPEN_BRACE + MARK.strong)) return false
  const last = before.value.length - 1
  return (before.value[last] === BRACKET_CLOSE || before.value[last] === NOTE_PREFIX) && escapeAt(c, before, last)
}

function bracketsBeforeComment(value: string): number[] {
  const open: number[] = []
  for (let index = 0; index < value.length; index++) {
    if (value[index] === BRACKET_OPEN) open.push(index)
    else if (value[index] === BRACKET_CLOSE && open.length > 0) open.pop()
  }
  return open
}

function repairBraceBeforeComment(c: Check, es: readonly Node[], at: number): void {
  for (let index = at - 1; index >= 0; index--) {
    const node = es[index]
    if (node?.type === 'soft_break' || node?.type === 'hard_break') return
    if (node?.type !== 'text') continue
    for (let brace = node.value.length - 2; brace >= 0; brace--) {
      if (node.value[brace] === OPEN_BRACE && REPAIR_MARKS.includes(node.value[brace + 1]!) && escapeAt(c, node, brace)) return
    }
  }
}

/** Notes the place of the cursor where both lists start a node there. A line break ends the line the offsets hold on. */
function setAnchor(es: readonly Node[], as: readonly Node[], at: Cursor): void {
  if (at.vi !== 0 || at.aj !== 0) return
  const pos = as[at.j]?.pos
  if (isBreak(es[at.i])) at.anchor = -1
  else if (pos !== undefined) {
    at.anchor = at.i
    at.anchorByte = pos.startOffset
  }
}

/**
 * After the two lists could not be compared further: moves the cursor to the next node of the
 * expected list at whose start, on the same line, a node of the parse starts too. Both lists
 * are parses of one source, so they can be compared again from there, and one round finds the
 * other deviations of the line (C2-W-091). False where there is no such place.
 */
/** The first parsed node from `j` on that starts at `offset` or later. */
function firstNodeFrom(as: readonly Node[], j: number, offset: number): number {
  while (j < as.length && (as[j]!.pos?.startOffset ?? -1) < offset) j++
  return j
}

function resumeAt(at: Cursor, i: number, j: number): boolean {
  at.i = i
  at.j = j
  at.vi = 0
  at.aj = 0
  return true
}

function resync(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const failed = as[at.j]?.pos
  if (at.anchor < 0 || failed === undefined) return false
  let offset = at.anchorByte
  let j = at.j
  for (let k = at.anchor; k < es.length && !isBreak(es[k]); k++) {
    j = firstNodeFrom(as, j, offset)
    if (k > at.i && offset >= failed.endOffset && as[j]?.pos?.startOffset === offset) return resumeAt(at, k, j)
    // The node alone, not as a list of one: a list places escapes for its end, which would land in the real writer.
    const own = writeInline(c.w, es[k]!, c.flags)
    // Container prefixes on later lines would stand between the offsets.
    if (own.includes('\n') && !spelledAt(c, offset, own)) return false
    offset += utf8Length(own)
  }
  return false
}

/** A failed construct on one line cannot hide constructs on following lines of the same paragraph. */
function nextBreak(nodes: readonly Node[], from: number): number {
  for (let at = from; at < nodes.length; at++) if (isBreak(nodes[at])) return at
  return nodes.length
}

/** The line ends in the spelling of `es` before `es[end]`. */
function writtenBreaks(c: Check, es: readonly Node[], end: number): number {
  const prior = c.breakPrefix
  // C2-W-010: a repair the comparison asks for changes no spelling before the next write, so the count stands.
  const current = prior?.nodes === es && prior.end <= end &&
    prior.escapes === c.w.escapes.size && prior.forms === c.w.forms.size && prior.flags === c.flags ? prior : null
  let breaks = current?.breaks ?? 0
  for (let k = current?.end ?? 0; k < end; k++) breaks += nodeBreaks(c, es[k]!)
  c.breakPrefix = { nodes: es, end, breaks, escapes: c.w.escapes.size, forms: c.w.forms.size, flags: c.flags }
  return breaks
}

/** Count the line endings of the node's actual spelling, including attributes and continuation wraps. */
export function nodeBreaks(c: Check, node: Node): number {
  const spelled = writeInline(c.w, node, c.flags)
  let breaks = 0
  for (let at = spelled.indexOf('\n'); at >= 0; at = spelled.indexOf('\n', at + 1)) breaks++
  return breaks
}

/** The line ends written before node `upto` of one list, counted forward so that the list is walked once. */
interface LineCount {
  upto: number
  breaks: number
}

/**
 * C2-W-088, a repeated round of the kind rescue: the comparison goes on behind the first break of the list at whose
 * written line the parse holds a break of the list too, so that both start the same line again.
 */
function resyncRescueLine(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, lines: LineCount): boolean {
  const first = as[0]?.pos
  if (first === undefined) return false
  let i = nextBreak(es, at.i)
  let j = nextBreak(as, at.j)
  while (i < es.length && j < as.length) {
    const actual = as[j]!.pos
    if (actual === undefined) return false
    const parsedLine = actual.startLine - first.startLine
    for (; lines.upto < i; lines.upto++) lines.breaks += nodeBreaks(c, es[lines.upto]!)
    const writtenLine = lines.breaks
    if (writtenLine === parsedLine && es[i]!.type === as[j]!.type) return resumeAt(at, i + 1, j + 1)
    if (writtenLine < parsedLine) i = nextBreak(es, i + 1)
    else j = nextBreak(as, j + 1)
  }
  return false
}

function resyncNextConstructLine(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const i = nextBreak(es, at.i + 1)
  const j = nextBreak(as, at.j)
  if (i === es.length || j === as.length || es[i]?.type !== as[j]?.type) return false
  const first = as[0]?.pos
  const actual = as[j]?.pos
  // The line is read from the written spelling: the positions of the tree are those of its source, which may differ.
  if (first === undefined || actual === undefined || actual.startLine - first.startLine !== writtenBreaks(c, es, i)) return false
  if (changes(c) === 0) loseTaken(c, es, { ...at }, i)
  return resumeAt(at, i + 1, j + 1)
}

export function compareInlines(c: Check, es: readonly Node[], as: readonly Node[], owner: Node): void {
  const outer = c.owner
  c.owner = owner
  compareList(c, es, as, owner)
  c.owner = outer
}

function noteStop(c: Check, e: Node, as: readonly Node[], at: Cursor): void {
  if (c.stopNode !== null) return
  c.stopNode = e
  c.stopByte = (as[at.j] ?? as[as.length - 1])?.pos?.startOffset ?? 0
}

function compareList(c: Check, written: readonly Node[], as: readonly Node[], owner: Node): void {
  const es = withLostContent(c, withCellSpaces(c, withoutLostCrs(afterBlankCrLines(c, written, as, owner), c.flags), owner))
  if (es === written) return compareWritten(c, es, as, owner)
  const before = c.losses.length
  compareWritten(c, es, as, owner)
  // C2-A-175: the lost node is reported already; what its content reads as is no loss of its own.
  const kept = c.losses.slice(before).filter(([node]) => !c.w.lostContent.has(node))
  c.losses.length = before
  pushAll(c.losses, kept)
}

/**
 * C2-A-175: `tree` with each lost ruby or small caps replaced by what its spelling reads as, or undefined where it holds
 * none. Such a node never reads back as itself, so a trial is judged on the tree it can give.
 */
export function withLostContentRead(w: Writer, tree: Node, supplied = false): Node | undefined {
  let changed = false
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return mergeTexts(value.flatMap((item: unknown) => {
        const node = item as Node
        return isRecord(item) && hasNoSpelling(w, node) ? readAlone(node) : [walk(item)]
      }))
    }
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, walk(field)]))
  }
  const readAlone = (node: Node): unknown[] => {
    changed = true
    if (supplied) {
      return bracketChildren(node).flatMap(child => hasNoSpelling(w, child) ? readAlone(child) : [walk(child)])
    }
    // A leading word keeps a spelling that starts like a block opener inline; the space keeps it apart from it.
    const read = parseChunk(w, `${LEAD}${writeInlines(w, [node], 0)}\n`).children[0]
    const inlines = read?.type === 'paragraph' ? [...read.children] : []
    const first = inlines[0]
    if (first?.type !== 'text' || !first.value.startsWith(LEAD)) return [node]
    if (first.value === LEAD) inlines.shift()
    else inlines[0] = { ...first, value: first.value.slice(LEAD.length) }
    return inlines
  }
  const result = walk(tree) as Node
  return changed ? result : undefined
}

/** C2-A-175: a lost ruby or small caps, which the writer writes as its content. */
export function hasNoSpelling(w: Pick<Writer, 'lost'>, node: Node): boolean {
  return (node.type === 'ruby' || node.type === 'small_caps') && w.lost.has(node)
}

/** Adjacent plain text nodes as the parse gives them, one node. */
function mergeTexts(items: unknown[]): unknown[] {
  const out: unknown[] = []
  for (const item of items) {
    const last = out[out.length - 1]
    if (isPlainText(item) && isPlainText(last)) out[out.length - 1] = { type: 'text', value: last.value + item.value }
    else out.push(item)
  }
  return out
}

function isPlainText(item: unknown): item is TextNode {
  return isRecord(item) && item['type'] === 'text' && Object.keys(item).every((key) => key === 'type' || key === 'value' || key === 'pos')
}

const LEAD = 'a '

/** `es` with each lost ruby or small caps replaced by its content in written order, nested ones too, or `es` itself. */
function withLostContent(c: Check, es: readonly Node[]): readonly Node[] {
  if (!es.some((node) => hasNoSpelling(c.w, node))) return es
  return es.flatMap((node) => (hasNoSpelling(c.w, node) ? withLostContent(c, lostContent(c, node)) : [node]))
}

function lostContent(c: Check, node: Node): Node[] {
  if (node.type !== 'ruby') return [...childNodes(node)]
  return node.pairs.flatMap((pair): Node[] => [...pair.base, pairMark(c, pair, '('), ...pair.annotation, pairMark(c, pair, ')')])
}

/** The stand-in for a parenthesis of the ruby fallback, which takes no escape. */
function pairMark(c: Check, pair: Node, mark: string): TextNode {
  const node = standIn(c.w, pair, 'ruby', mark)
  c.w.lostContent.add(node)
  return node
}


/** The parse holds no text for the task box and the blanks behind it, which start the texts of `es`. */
function stepOverBox(es: readonly Node[], at: Cursor): void {
  let left = BOX_LENGTH
  for (let node = es[at.i]; node?.type === 'text'; node = es[++at.i]) {
    const value = node.value
    let end = Math.min(left, value.length)
    left -= end
    if (left === 0) while (isBlank(value.charCodeAt(end))) end++
    if (end === value.length) continue
    at.vi = end
    return
  }
}

const BOX_LENGTH = 3

/**
 * Moves the cursor behind a difference to where the lists can be compared again. False where there is no such place.
 * C2-W-125: behind a content that ended early a text difference asks for nothing in this list, even where the lists
 * align again; the procedure runs again from the backslash that round placed. A repeated round of the kind rescue asks
 * again where they align, so that one round repairs every place (C2-W-088, carve#7899).
 */
function resumeBehind(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor, lines: LineCount): boolean {
  if (!(at.hasPlaces && stepOverLostText(c, es, as, at)) && !resumeByPlace(c, es, as, at) &&
    !resync(c, es, as, at) && !stepOverLostText(c, es, as, at) && !stepOverCommentedBreak(es, as, at) &&
    !(c.rescueRound && resyncRescueLine(c, es, as, at, lines)) && !resyncNextConstructLine(c, es, as, at)) return false
  if (c.rescueRound) c.cut = false
  return true
}

function compareWritten(c: Check, es: readonly Node[], as: readonly Node[], owner: Node): void {
  const at: Cursor = { i: 0, vi: 0, j: 0, aj: 0, anchor: -1, anchorByte: 0, hasPlaces: c.places !== null }
  const lines: LineCount = { upto: 0, breaks: 0 }
  if (c.boxed !== null && es[0] === c.boxed) stepOverBox(es, at)
  while (at.i < es.length) {
    // Behind a content that ended early both cursors can stand at a node start without standing at the same byte.
    if (!(c.rescueRound && c.cut)) setAnchor(es, as, at)
    const e = es[at.i]!
    const more = e.type === 'text' ? matchText(c, e, es, as, at, owner) : matchNode(c, e, es, as, at, owner)
    if (!more && !resumeBehind(c, es, as, at, lines)) return noteStop(c, e, as, at)
  }
  if (at.j >= as.length) return
  // C2-W-005, C2-W-069: the content read on past its end, as its closer paired later, so the node takes the braced form
  // in every round, the kind rounds included (carve#6482).
  if (isPaired(owner) && hasOtherForm(c, owner)) changeForm(c, owner)
  else if (!escapeUnclosedBrackets(c, owner)) c.losses.push([owner, null])
}

/** Compares a node that the writer took from the sidecar as it was typed: any difference sends it back to the tree form. */
function compareRaw(c: Check, e: Node, a: Node): void {
  const probe = createCheck(c.w)
  probe.flags = c.flags
  compareFields(probe, e, a)
  if ('children' in e) compareInlines(probe, e.children, childNodes(a), e)
  // A difference behind another change of this round may come from that change, so the next round decides.
  if (changes(probe) + probe.losses.length > 0 && changes(c) === 0) changeForm(c, e)
  else if (changes(probe) + probe.losses.length > 0) c.misaligned = true
}

function compareFields(c: Check, e: Node, a: Node): void {
  for (const field of differingFields(c, e, a)) c.losses.push([e, field])
}

/** C2-W-117: the block `e` lost a field already, which hides none of its other fields. Its content is not compared again. */
function compareOtherFields(c: Check, e: Node, a: Node): void {
  if (e.type !== a.type || isLostWhole(c.w, e)) return
  for (const field of differingFields(c, e, a)) if (!c.w.lost.holds(e, field)) c.losses.push([e, field])
}

/** C2-X-023, C2-W-117: whether the source of the extension `e` reads as `a`. A field of `e` it cannot spell is lost alone. */
function compareSource(c: Check, e: Node, a: Node, expected = e): boolean {
  const core = coreOfSource(expected, a, c.w)
  if (core === undefined) return false
  // A field that only `a` has, or another language, comes from the text behind the source, which takes the escape.
  for (const field of differingFields(c, core, a)) {
    if (Object.hasOwn(e, field) && (field !== 'lang' || a.lang === undefined)) c.losses.push([e, field])
  }
  return true
}

export function compareInline(c: Check, e: Node, a: Node): void {
  if (compareSource(c, e, a)) return
  if ('key' in e && e.key !== undefined && hasOtherForm(c, e)) return compareRaw(c, e, a)
  compareFields(c, e, a)
  if (!('children' in e)) return
  const outer = c.flags
  c.flags = (c.flags & ~AT_PAIRED_END) | contentFlag(e.type)
  compareInlines(c, e.children, childNodes(a), e)
  c.flags = outer
}

/** The block `e` read back as a block of another type. */
function blockMismatch(c: Check, e: Node): void {
  c.misaligned = true
  // C2-W-092: the first line of a paragraph read as a block opener.
  if (e.type === 'paragraph' && e.children.length > 0) escapeLineStart(c, e.children, firstReadLine(e.children), e)
  else c.losses.push([e, null])
}

/** The block `e` has no block in the parse: the block above it took its lines. */
function missingBlock(c: Check, e: Node): void {
  // C2-W-016: a paragraph whose line holds only a CR, and spaces, is a blank line once the line ending takes the CR.
  if (isBlankCrParagraph(e)) return loseBlankCrLines(c, e)
  const first = e.type === 'paragraph' ? e.children[0] : undefined
  if (first?.type === 'text' && endsLineWithCr(first.value, 0)) {
    c.losses.push([first, 'value'])
    return
  }
  // C2-W-092: a paragraph that reads as a line of the block above. C2-W-059: a comment stands behind a blank line instead.
  if (e.type === 'paragraph' && e.children.length > 0) escapeLineStart(c, e.children, 0, e)
  else if (hasOtherForm(c, e)) changeForm(c, e)
  else c.losses.push([e, null])
}

function readSpelledCounts(c: Check, e: Node, a: Node): void {
  if (e.type !== 'table' || a.type !== 'table') return
  c.spelled = new SpelledCells(e)
  c.parsedSpelled = new SpelledCells(a)
}

function tableRows(table: TableNode): TableRowNode[] {
  return table.children.flatMap((group) => (group.type === 'comment' ? [] :
    group.children.filter((row): row is TableRowNode => row.type === 'table_row')))
}

function sameGroups(e: TableNode, a: TableNode): boolean {
  return e.children.length === a.children.length && e.children.every((group, at) => {
    const other = a.children[at]!
    return group.type === other.type && childNodes(group).length === childNodes(other).length
  })
}

/**
 * C2-B-169, C2-B-178: a text backtick can split a header row at a pipe of a code span, which takes the row out of the
 * head. Its cells then ask for the escape. False, with nothing asked for, where they ask for none.
 */
function compareRegrouped(c: Check, e: TableNode, a: TableNode): boolean {
  if (sameGroups(e, a)) return false
  const before = changes(c)
  const losses = c.losses.length
  const misaligned = c.misaligned
  const parsed = tableRows(a)
  tableRows(e).slice(0, parsed.length).forEach((row, at) => compareBlock(c, row, parsed[at]!))
  if (changes(c) > before) return true
  c.losses.length = losses
  c.misaligned = misaligned
  return false
}

const QUOTED_TITLES: ReadonlySet<string> = new Set(['div', 'admonition', 'directive'])

function compareTitle(c: Check, title: readonly Node[], parsed: readonly Node[], e: Node): void {
  const outer = c.inTitle
  c.inTitle = QUOTED_TITLES.has(e.type)
  compareInlines(c, title, parsed, e)
  c.inTitle = outer
}

/** The bytes `nodes` take in the written source. */
export function spelling(c: Check, nodes: readonly Node[]): string {
  const spelled = writeInlines(c.w, nodes, c.flags)
  return c.inTitle ? titleQuotes(spelled) : spelled
}

function compareSlots(c: Check, e: Node, a: Node): void {
  const title = titleOf(e)
  const parsedTitle = titleOf(a)
  if (title !== undefined) compareTitle(c, title, parsedTitle ?? [], e)
  else if (parsedTitle !== undefined) c.losses.push([e, 'title'])
  const caption = captionOf(e)
  const parsedCaption = captionOf(a)
  if (caption !== undefined && parsedCaption !== undefined) compareBlock(c, caption, parsedCaption)
  else if (caption !== parsedCaption) c.losses.push([caption ?? e, caption === undefined ? 'caption' : null])
}

/**
 * Compares one block with its parse. Returns false where the blocks behind it cannot be compared. `absorbed`: a lost
 * block written after `e` reads as its last block, so the parse of `e` may end in more blocks than `e` has.
 */
function consumedAttributePrefix(children: readonly Node[]): number {
  let from = 2
  while (true) {
    const first = children[from]
    if (first?.type !== 'text' || children[from + 1]?.type !== 'soft_break' ||
      !isAttributeLine(first.value, 0, first.value.length)) return from
    from += 2
  }
}

function reportConsumedAttributeLine(c: Check, e: Node, a: Node): number {
  // C2-W-088: a literal attribute line consumed as attributes of the following paragraph is a
  // reported block opener. Give it a line kind so every matching line of this leaf is escaped.
  if (e.type !== 'paragraph' || a.type !== 'paragraph' || e.attrs !== undefined || a.attrs === undefined) return 0
  const first = e.children[0]
  if (first?.type !== 'text' || e.children[1]?.type !== 'soft_break' || !isAttributeLine(first.value, 0, first.value.length)) {
    return escapeAttributeLines(c, e, a)
  }
  escapeLineStart(c, e.children, 0, e)
  // These text and break nodes became block attributes in the parse. Comparing them with the
  // paragraph's first remaining text would mistake a key character for a missing inline opener.
  return consumedAttributePrefix(e.children)
}

/** The text that starts the first leaf of the item `item`. */
function itemText(item: Node): TextNode | undefined {
  const first = childNodes(item)[0]
  const lead = first === undefined ? undefined : childNodes(first)[0]
  return lead?.type === 'text' ? lead : undefined
}

/**
 * C2-B-046: the parse read a task box at the start of the item `e`, which has none. The opening bracket of its text
 * takes the backslash and gives the kind `[` (C2-W-088), and the comparison of that text starts behind the box. Returns
 * false where there is no such box.
 */
function escapeTaskBox(c: Check, e: Node, a: Node): boolean {
  if (e.type !== 'list_item' || a.type !== 'list_item' || e.task !== undefined || a.task === undefined) return false
  const lead = itemText(e)
  if (lead === undefined || !lead.value.startsWith(BRACKET_OPEN) || !escapeAt(c, lead, 0)) return false
  if (c.stageB) {
    const last = c.escapes.at(-1)
    if (last !== undefined) c.constructs.add(last)
  }
  c.boxed = lead
  c.misaligned = true
  return true
}

/** The containers whose content stands at a content column. */
const CONTENT_COLUMN: ReadonlySet<Node['type']> = new Set(['list_item', 'footnote', 'definition_description'])

function compareChildren(c: Check, e: Node, a: Node, absorbed: boolean): void {
  // C2-N-081: the children of an include are a result of its expansion, which the source does not hold.
  if (e.type === 'include') return
  if (e.type === 'table' && a.type === 'table' && compareRegrouped(c, e, a)) return
  const outer = c.atContentColumn
  if (CONTENT_COLUMN.has(e.type)) c.atContentColumn = true
  else if (ITEM_BREAKERS.has(e.type)) c.atContentColumn = false
  compareBlocks(c, childNodes(e), childNodes(a), e, absorbed)
  c.atContentColumn = outer
}

/** C2-X-082: the caption of a claimed fence is compared as that of a code block. Returns false where the fences differ. */
function compareClaimedFence(c: Check, e: Node, a: Node): boolean {
  const caption = captionedFence(e)?.caption
  if (caption === undefined) return false
  const fence = withoutCaption(e)
  const read = withoutCaption(a)
  if (!treesEqual(fence, read) && !compareSource(c, e, read, fence)) return false
  const parsed = writtenCaption(a)
  if (parsed === undefined) c.losses.push([caption, null])
  else compareBlock(c, caption, parsed)
  return true
}

function compareBlock(c: Check, e: Node, a: Node, absorbed = false): boolean {
  if (c.w.lost.has(e)) {
    compareOtherFields(c, e, a)
    return true
  }
  if (compareClaimedFence(c, e, a)) return true
  if (compareSource(c, e, a)) return true
  if (e.type !== a.type) {
    // A line-block line can be read as a comment fence instead of as text.
    // Its text opener, rather than the line node, takes the repair escape.
    if (e.type === 'line' && a.type === 'comment') escapeLineStart(c, childNodes(e), 0, e)
    else blockMismatch(c, e)
    return false
  }
  const { spelled, parsedSpelled } = c
  const flags = c.flags
  readSpelledCounts(c, e, a)
  if (e.type === 'table_cell') c.flags |= IN_CELL
  const consumed = reportConsumedAttributeLine(c, e, a)
  if (!escapeTaskBox(c, e, a)) compareFields(c, e, a)
  // A content that ended early in another block keeps nothing of this one from being compared.
  c.cut = false
  if (isInlineParent(e)) compareContent(c, e, a, consumed)
  else compareChildren(c, e, a, absorbed)
  compareSlots(c, e, a)
  c.spelled = spelled
  c.parsedSpelled = parsedSpelled
  c.flags = flags
  return true
}

/** C2-W-117: reports the soft breaks that start a paragraph, which are blank lines above it, and returns their count. */
function loseLeadingBreaks(c: Check, e: Node & { children: Node[] }, a: Node, from: number): number {
  if (e.type !== 'paragraph' || e.children[from]?.type !== 'soft_break' || childNodes(a)[0]?.type === 'soft_break') return 0
  let end = from
  for (let node = e.children[end]; node?.type === 'soft_break'; node = e.children[++end]) c.losses.push([node, null])
  return end - from
}

function compareContent(c: Check, e: Node & { children: Node[] }, a: Node, consumed: number): void {
  const outer = c.stopNode
  c.stopNode = null
  consumed += loseLeadingBreaks(c, e, a, consumed)
  compareInlines(c, consumed === 0 ? e.children : e.children.slice(consumed), childNodes(a), e)
  if ((c.stageB || c.stopNode !== null && c.w.kindRounds) && isLeafBlock(e)) reportUnheld(c, e, a)
  c.stopNode = outer ?? c.stopNode
}

/** Notes whether a blank line splits `e` into `parts`, and returns where the content of `e` goes on then. */
function enterSplit(c: Check, parts: readonly Node[] | undefined, e: Node): [readonly Node[], number] | null {
  c.splitLeaf = parts === undefined ? null : e
  return parts === undefined ? null : [parts, 0]
}

/** `compareBlock`, for which a paragraph `behind` an additional block of the parse asks nothing where it reads the same. */
function compareAligned(c: Check, e: Node, block: Node, absorbed: boolean, behind: boolean): boolean {
  return (behind && c.stageB && e.type === 'paragraph' && treesEqual(e, block)) || compareBlock(c, e, block, absorbed)
}

/** Compares the blocks `es` with their parse `as` in order. Returns false where the blocks behind cannot be compared. */
function compareInOrder(c: Check, { es, as, split }: AlignedBlocks, absorbed: boolean): boolean {
  let read = 0
  const before = changes(c)
  for (let at = 0; at < es.length && read < as.length; at++) {
    // A lost block that reads as the last block of the one above is reported once, not with every container it joined.
    const takes = at === es.length - 1 ? absorbed : es.length - at > as.length - read && c.w.lost.has(es[at + 1]!)
    const e = es[at]!
    if (changes(c) > before) read = readFrom(c, e, as, read)
    const block = as[read++]!
    const [roots, from] = enterSplit(c, split.get(block), e) ?? [as, read - 1]
    if (!compareAligned(c, e, block, takes, read - 1 > at)) {
      if (block.type !== 'paragraph') repairOpenedLine(c, childNodes(e), e, block)
      return resumeLeafLine(c, e, roots, from)
    }
    resumeEndedLeaf(c, e, roots, from)
    // Such lost blocks take no block of the parse, so the blocks behind them meet their own parse (C2-B-137).
    while (takes && es.length - at - 1 > as.length - read && c.w.lost.has(es[at + 1]!)) at++
  }
  return true
}

/** Whether the inlines of `e` hold a lost soft break: its blank line split the block, which is reported there. */
export function holdsLostBreak(c: Check, e: Node): boolean {
  if (!isInlineParent(e)) return false
  return childNodes(e).some((node) => (node.type === 'soft_break' && c.w.lost.has(node)) || holdsLostBreak(c, node))
}

/** Compares the blocks `es` of `owner`, as they were written, with their parse `as`. */
export function compareBlocks(c: Check, es: readonly Node[], as: readonly Node[], owner: Node, absorbed = false): void {
  const forms = c.forms.length
  const losses = c.losses.length
  compareRead(c, es, as, owner, absorbed)
  const isSplit = c.losses.length > losses && es.some((node) => isInlineParent(node) && holdsBlankLine(node))
  if (isSplit) c.settlesByText = true
  else if (!holdsUnknownForm(c, es)) return
  comparePlaced(c, es, as, new Set(c.forms.slice(forms)), {
    write: (nodes, flags) => writeInlines(c.w, nodes, flags),
    compare: (e, a) => { compareBlock(c, e, a) },
    escapeLineStart: (nodes, first) => { escapeLineStart(c, nodes, 0, first) },
  })
}

/**
 * C2-B-123, C2-W-092: the line of a line block at `from` ends the block, and so would every later line that is a bare
 * colon run. One round escapes all of them.
 */
function escapeClosers(c: Check, lines: readonly Node[], from: number): void {
  for (let at = from; at < lines.length; at++) {
    const line = lines[at]!
    const nodes = childNodes(line)
    const first = nodes[0]
    if (at === from || (nodes.length === 1 && first?.type === 'text' && BARE_DIV_LINE.test(first.value) && !c.w.escapes.has(first))) {
      escapeLineStart(c, nodes, 0, line)
    }
  }
}

function compareRead(c: Check, es: readonly Node[], as: readonly Node[], owner: Node, absorbed: boolean): void {
  const aligned = withoutBlankParagraphs(c, readBlocks(c, es), as, (node) => writeInlines(c.w, node.children, contentFlags(c, node)))
  es = aligned.es
  as = aligned.as
  const end = alignedBlockEnd(c, es, as)
  if (end < es.length) {
    as = as.slice(0, as.length - es.length + end)
    es = es.slice(0, end)
  }
  const before = changes(c)
  if (!compareInOrder(c, { ...aligned, es, as }, absorbed)) return
  // What a lost block was written as has its own count of blocks.
  if (es.length === as.length || changes(c) > before || es.some((e) => c.w.lost.has(e) || holdsLostBreak(c, e))) return
  if (absorbed && es.length < as.length) return
  // A line of a line block that reads as its closer ends the block (C2-B-123).
  const missing = es[as.length]
  // The blocks below differ in number, so a line of one of them may have opened a block (C2-W-092).
  c.misaligned = true
  if (owner.type === 'line_block' && missing !== undefined) escapeClosers(c, es, as.length)
  else if (es.length > as.length) missingBlock(c, es[as.length]!)
  else c.losses.push([interruptedInline(c, es, as) ?? owner, null])
}
