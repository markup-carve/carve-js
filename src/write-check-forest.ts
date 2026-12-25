// Writer repair checks for inline forests, bracket chains and line content.
// The escaping test of the writer (C2-W-088 to C2-W-091): the written blocks are parsed again
// and compared with the tree they were written from. Where the parse reads a construct that the
// tree does not hold, the opener of that construct takes a backslash; where a construct of the
// tree did not form, it takes its other spelling (C2-W-005). What neither repairs is a loss.
import {
  ACROSS_OPENERS, BRACED_DASH_OFFSET, BRACKET_CLOSE, BRACKET_OPEN, BRACKET_OR_INVALID, CHAIN_OPENERS, CODE_MARK, CROSSING_ATOMS,
  DASH_MARK, DASH_OFFSET, CODE_END_TYPES, ESCAPE_MARK, LABEL_MARK, LINE_COMMENT, NOTE_OPEN, NOTE_PREFIX, OPEN_BRACE, canCloseBare,
  canOpenBare, isBracketMark, isBracketPrefix,
} from './write-tables.ts'
import {
  childNodes,
  isBreak,
  writtenInlines, type EmphasisNode,
  type LinkNode, type Node, type StrongNode,
  type TextNode,
} from './ast.ts'
import { isSecondHalf, unitBytes } from './positions.ts'
import { BRACED_NODES } from './inline-tables.ts'
import { braceBlock, isKey } from './write-attributes.ts'
import { holdsCaretPair } from './write-pending-note.ts'
import { escapeOffsets } from './write-inline-text.ts'
import { AT_PAIRED_END, IN_BRACKET, IN_CELL, IN_EMPHASIS, IN_STRONG, writeEnclosed, writeInlines } from './write-inline.ts'
import { exhausted, parseChunk } from './write-readback.ts'
import type { Writer } from './write-state.ts'

import type { Check } from './write-check-state.ts'

import { escapeAt, isEscaped } from './write-compare-values.ts'

import { BRACKETED, CLOSING_MARKS, contentFlag, escapeLeadingOpener, leadingTexts } from './write-check-openers.ts'

import { standIn } from './write-probes.ts'
import { textsBelow } from './write-text-nodes.ts'

import { hasOpenerShape } from './write-check.ts'

/**
 * A span whose attribute block holds a line break forms in no spelling: the block closes the span (C2-I-040) and is all
 * on one line (C2-I-028). A table row is written on one line, which takes the break out of the block.
 */
export function unformable(node: Node, flags: number): boolean {
  return node.type === 'span' && (flags & IN_CELL) === 0 && /[\r\n]/u.test(braceBlock(node))
}

/** Text of a simple span forest, with its potential openers. */
export function forestText(node: TextNode, inside: boolean, escapes: Map<TextNode, number[]>): boolean {
  if (!inside || node.value !== BRACKET_OPEN + ' ') return false
  escapes.set(node, [0])
  return true
}

export function forestWrapper(node: Node, inside: boolean): boolean {
  return node.type === 'paragraph' || (!inside && (node.type === 'emphasis' || node.type === 'strong'))
}

/** Only the span attribute block is authored by this shortcut; other fields need the loss check. */
export function forestFieldsCanForm(node: Node): boolean {
  if (node.data !== undefined || node.metadata !== undefined || node.lang !== undefined || node.dir !== undefined ||
    node.pos !== undefined || node.segments !== undefined) return false
  if (node.type !== 'span' && node.attrs !== undefined) return false
  if (node.type === 'paragraph' && (node.role !== undefined || node.caption !== undefined)) return false
  if (node.type === 'span' && !forestSpanAttrsCanForm(node)) return false
  return true
}

/** A simple set of named values cannot be reframed as id, class, or language fields. */
export function forestKeyCanForm(key: string): boolean {
  return isKey(key) && key === key.toLowerCase() && !['id', 'class', 'lang', 'dir'].includes(key)
}

/**
 * The block holds only keys, so it has a line break (C2-I-028) or a bracket the forest cannot write exactly where a
 * value does.
 */
export function forestValueCanForm(value: string): boolean {
  return !BRACKET_OR_INVALID.test(value)
}

export function forestSpanAttrsCanForm(node: Node): boolean {
  if (node.type !== 'span') return false
  const attrs = node.attrs
  const pairs = attrs?.keyValues
  if (attrs?.id !== undefined || attrs?.classes !== undefined || pairs === undefined || pairs.length === 0) return false
  if (pairs.length === 1) return forestKeyCanForm(pairs[0]![0]) && forestValueCanForm(pairs[0]![1])
  const seen = new Set<string>()
  for (const [key, value] of pairs) {
    if (!forestKeyCanForm(key) || !forestValueCanForm(value) || seen.has(key)) return false
    seen.add(key)
  }
  return true
}

export function forestNodeCanForm(node: Node, inside: boolean, escapes: Map<TextNode, number[]>): boolean {
  if (!forestFieldsCanForm(node)) return false
  if (node.type === 'span') return true
  if (node.type === 'text') return forestText(node, inside, escapes)
  return forestWrapper(node, inside)
}

/** Every node the shortcut writes must be supported by a bracket opener in its subtree. */
export function forestNodesCanForm(scanned: readonly Node[], escapes: Map<TextNode, number[]>): boolean {
  const hasOpener = new Map<Node, boolean>()
  for (let at = scanned.length - 1; at >= 0; at--) {
    const node = scanned[at]!
    const found = node.type === 'text' ? escapes.has(node) : childNodes(node).some((child) => hasOpener.get(child))
    if (node.type !== 'paragraph' && node.type !== 'text' && !found) return false
    hasOpener.set(node, found)
  }
  return true
}

/** Independent formable span branches in one paragraph share a bracket kind in the repair. */
export function simpleSpanForest(nodes: readonly Node[]): Map<TextNode, number[]> {
  const escapes = new Map<TextNode, number[]>()
  if (nodes.length !== 1 || nodes[0]?.type !== 'paragraph') return escapes
  const pending: [Node, boolean][] = [[nodes[0], false]]
  const scanned: Node[] = []
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const [node, inside] = item
    scanned.push(node)
    if (!forestNodeCanForm(node, inside, escapes)) return new Map<TextNode, number[]>()
    for (const child of childNodes(node)) pending.push([child, inside || node.type === 'span'])
  }
  return forestNodesCanForm(scanned, escapes) ? escapes : new Map<TextNode, number[]>()
}

/** Neither `e` nor a node around it can form, so no escape makes one form. */
export function noneForms(c: Check, e: Node): boolean {
  return unformable(e, c.flags) && !c.formsAround && c.around.every(([list, at, flags]) => unformable(list[at]!, flags))
}

/** Whether a construct can open in the content of `e` and run on over its closer. */
export function mayCross(c: Check, e: Node, flags: number): boolean {
  const type: string = e.type
  // A span is written as a link label is; a note is probed behind a stand-in for its sigil.
  if ((!isPairedMark(e) && type !== 'span' && type !== 'inline_footnote') || !('children' in e)) return false
  if (!textsBelow(e, writtenInlines).some((text) => opensAcross(text.value))) return false
  return type !== 'link' || canCrossLinkCloser(c.w, e.children as Node[], flags)
}

/** The opener of a construct that runs on over the closers around its node is reported; any other backslash is a trial. */
export function reportOpeners(c: Check, from: number): void {
  for (const escape of c.escapes.slice(from)) if (ACROSS_OPENERS.includes(escape[0].value[escape[1]]!)) c.reported.add(escape)
}

/**
 * At the end of its list, the construct runs on over the closers of the nodes around it and the inlines behind them,
 * up to `MAX_ACROSS` nodes in all.
 */
export function outerInlines(c: Check, taken: number): Node[] {
  const inlines: Node[] = []
  for (let k = c.around.length - 1; k >= 0 && taken <= MAX_ACROSS; k--) {
    const [list, at, flags] = c.around[k]!
    const owner = list[at]!
    const suffix = closerOf(c.w, owner, flags)
    if (suffix === null) break
    inlines.push(standIn(c.w, owner, 'closer', closingStandIn(owner, suffix)))
    let end = at + 1
    while (end < list.length && taken <= MAX_ACROSS) {
      inlines.push(list[end++]!)
      taken++
    }
    if (end < list.length) break
  }
  return inlines
}

/** The mark `mark` and those of the paired nodes around the content under comparison. */
export function aroundMarks(c: Check, mark: string | undefined): string {
  let marks = mark ?? ''
  for (const [list, at] of c.around) {
    const owner = list[at]!
    if (isPairedMark(owner) && owner.type !== 'link') marks += CLOSING_MARKS.get(owner.type) ?? ''
  }
  return marks
}

/** A closing mark of an outer node pairs with nothing in the probe, so it stands in as characters that open nothing. */
export function closingStandIn(node: Node, suffix: string): string {
  return BRACKETED.has(node.type) || node.type === 'link' ? suffix : ';'.repeat(suffix.length)
}

/** The markup that closes a paired or bracketed node, as it is written: its spelling behind its content, or null. */
export function closerOf(w: Writer, node: Node, flags: number): string | null {
  const type = node.type
  if ((!PAIRED_MARKS.includes(type) && !BRACKETED.has(type)) || !('children' in node)) return null
  const spelled = writeInlines(w, [node], flags)
  const content = writeEnclosed(w, node.children as Node[], (flags & ~AT_PAIRED_END) | contentFlag(type))
  if (type === 'link') return spelled.slice(1 + content.length)
  if (PAIRED_MARKS.includes(type)) return spelled.slice(spelled.length - (spelled.length - content.length) / 2)
  const start = type === 'inline_footnote' ? 2 : spelled.indexOf(BRACKET_OPEN) + 1
  return start > 0 && spelled.slice(start, start + content.length) === content ? spelled.slice(start + content.length) : null
}

/** The terminal link of a nested chain has no markup that can expose another label opener. */
export function settledTerminal(link: LinkNode): boolean {
  if (link.children.some((child) => child.type === 'link')) return true
  const child = link.children[0]
  return link.children.length === 1 && child?.type === 'text'
}

/** Whether bare text contains another construct opener or an unclosed bracket. */
export function textCanCross(w: Pick<Writer, 'escapes'>, node: TextNode, flags: number, state: { brackets: number }): boolean {
  const escaped = escapeOffsets(w, node, flags)
  let next = 0
  for (let at = 0; at < node.value.length; at++) {
    if (escaped[next] === at) {
      next++
      continue
    }
    const char = node.value[at]
    if (CROSSING_ATOMS.includes(char!)) return true
    if (char === BRACKET_OPEN) state.brackets++
    else if (char === BRACKET_CLOSE && state.brackets > 0) state.brackets--
  }
  return false
}

/** A link bounds its own bracket pairs only if every nested label is settled as well. */
export interface CrossItem { node: Node, flags: number }

export function pushCrossChildren(pending: CrossItem[], node: EmphasisNode | StrongNode, flags: number): void {
  const inside = flags | (node.type === 'strong' ? IN_STRONG : IN_EMPHASIS)
  for (let at = node.children.length - 1; at >= 0; at--) pending.push({ node: node.children[at]!, flags: inside })
}

export function crossNode(w: Pick<Writer, 'escapes'>, item: CrossItem, pending: CrossItem[], state: { brackets: number }): boolean {
  const { node } = item
  if (node.type === 'link') return !settledTerminal(node) || canCrossLinkCloser(w, node.children, item.flags | IN_BRACKET)
  if (node.type === 'text') return textCanCross(w, node, item.flags, state)
  if (node.type !== 'strong' && node.type !== 'emphasis') return true
  pushCrossChildren(pending, node, item.flags)
  return false
}

export function canCrossLinkCloser(w: Pick<Writer, 'escapes'>, children: readonly Node[], flags: number): boolean {
  const state = { brackets: 0 }
  const pending = children.map((node) => ({ node, flags })).reverse()
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) if (crossNode(w, item, pending, state)) return true
  return state.brackets !== 0
}

// The inlines behind a node that a probe across its closing mark reads, at most.
export const MAX_ACROSS = 16

export function opensAcross(value: string): boolean {
  for (const opener of ACROSS_OPENERS) if (value.includes(opener)) return true
  return false
}

/**
 * C2-I-047, C2-I-048: whether `value` holds `mark` where its neighbors let it open or close. A mark between two word
 * characters, or between two spaces, pairs with nothing; a mark at an edge of the text is counted, as its neighbor
 * there is markup this test does not see.
 */
export function holdsPairingMark(value: string, mark: string): boolean {
  for (let at = value.indexOf(mark); at >= 0; at = value.indexOf(mark, at + 1)) {
    if (at === 0 || at === value.length - 1) return true
    const before = value.codePointAt(isSecondHalf(value, at - 1) ? at - 2 : at - 1)!
    const after = value.codePointAt(at + 1)!
    if (canOpenBare(before, after) || canCloseBare(before, after)) return true
  }
  return false
}

// The nodes spelled with one mark before and one after their content, or with a brace around those marks.
export const PAIRED_MARKS: readonly string[] = [...BRACED_NODES, 'link']

export function isPairedMark(node: Node): node is Node & { children: Node[] } {
  return PAIRED_MARKS.includes(node.type) && 'children' in node
}

/** A paragraph line, and a paragraph in an item up to the start of its second line. */
const AT_MARGIN = 'x\n'
const IN_ITEM = '- x\n  '

/** The nodes of a line with what stands behind them in the source, such as the closer of the node they end. */
type Closed = (line: readonly Node[]) => readonly Node[]

/**
 * C2-W-026, C2-W-092: each line inside the content of `es[i]` that interrupts a paragraph would end that node, so each
 * takes the escape of its opener, as does a line comment, which would take the closer of the node. The parse shows only
 * the first: its block hides the openers behind it (C2-W-088).
 */
export function escapeContentLine(c: Check, es: readonly Node[], i: number): boolean {
  return escapeLinesInside(c, es[i]!, (line) => [...line, ...wholeLineAt(es, i + 1)], false)
}

/** Returns `asked`, or true where a line inside `e` takes an escape. */
function escapeLinesInside(c: Check, e: Node, closed: Closed, asked: boolean): boolean {
  if (!('children' in e)) return asked
  const nodes = e.children
  const inside: Closed = (line) => closed([{ ...e, children: line } as Node])
  for (const [at, node] of nodes.entries()) {
    const line = wholeLineAt(nodes, at + 1)
    const behind = at + 1 + line.length < nodes.length ? (own: readonly Node[]) => own : inside
    asked = escapeLinesInside(c, node, (own) => behind([...own, ...line]), asked)
    if (!isBreak(node) || line[0]?.type !== 'text' || !hasOpenerShape(nodes, at + 1)) continue
    // The parse reports the first line, so it opens a block, whatever the nodes around `e` put behind it.
    const lines = asked ? behind([STAND_IN, SOFT_BREAK, ...line]) : [STAND_IN, SOFT_BREAK, ...lineAt(nodes, at + 1)]
    if (!line[0].value.startsWith(LINE_COMMENT) && !endsContent(c, lines)) continue
    asked = escapeLeadingOpener(c, leadingTexts(nodes, at + 1)) || asked
  }
  return asked
}

const STAND_IN: Node = { type: 'text', value: 'x' }
const SOFT_BREAK: Node = { type: 'soft_break' }

/** Whether the second line of `lines` interrupts the paragraph of the first at the column of the content. */
function endsContent(c: Check, lines: readonly Node[]): boolean {
  const [, second = ''] = writeInlines(c.w, lines, c.flags).split('\n', 2)
  return opensBehind(c, second, c.atContentColumn ? IN_ITEM : AT_MARGIN)
}

/** C2-W-092: whether the line that starts at `nodes[from]`, as a later line of a paragraph, interrupts it. */
export function interruptsParagraph(c: Check, nodes: readonly Node[], from: number): boolean {
  // A node of the line may hold later lines, which are not the ones asked about.
  const [first = ''] = writeInlines(c.w, lineAt(nodes, from), c.flags).split('\n', 1)
  return opensBehind(c, first, AT_MARGIN)
}

function lineAt(nodes: readonly Node[], from: number): readonly Node[] {
  let end = from
  while (end < nodes.length && !isBreak(nodes[end])) end++
  return nodes.slice(from, end)
}

/** `lineAt` with the hard break that ends the line, which writes a backslash there. */
function wholeLineAt(nodes: readonly Node[], from: number): readonly Node[] {
  const line = lineAt(nodes, from)
  const end = nodes[from + line.length]
  return end?.type === 'hard_break' ? [...line, end] : line
}

function opensBehind(c: Check, written: string, before: string): boolean {
  const line = before + written
  const known = c.w.lineOpens.get(line)
  if (known !== undefined || exhausted(c.w)) return known ?? false
  let blocks: readonly Node[] = parseChunk(c.w, line).children
  const [list] = blocks
  const [item] = list === undefined || before !== IN_ITEM ? [] : childNodes(list)
  if (item !== undefined && blocks.length === 1) blocks = childNodes(item)
  const opens = blocks.length !== 1 || blocks[0]?.type !== 'paragraph'
  c.w.lineOpens.set(line, opens)
  return opens
}

/** How far behind the start of the construct `a` its opener takes the backslash (C2-W-090, C2-W-099). */
export function openerShift(a: Node): number {
  if (a.type === 'image' || a.type === 'literal_inline' || a.type === 'inline_footnote') return 1
  if (a.type === 'math') return a.display ? 2 : 1
  if (a.type !== 'smart_punctuation') return 0
  const source = a.source
  // The second hyphen, also of the braced en dash `{--}` (C2-I-043).
  return source.startsWith(OPEN_BRACE + DASH_MARK) ? BRACED_DASH_OFFSET : source.startsWith(DASH_MARK) ? DASH_OFFSET : 0
}

/** The text of `e` holds, at `at`, what the parse read as the construct `a`. */
export function escapeOpener(c: Check, es: readonly Node[], i: number, at: number, a: Node): void {
  const e = es[i] as TextNode
  const value = e.value
  let start = at
  // C2-I-023: a line comment takes the spaces before it.
  while (start < value.length && (value[start] === ' ' || value[start] === '\t')) start++
  if (a.type === 'inline_footnote' && escapeEarlyNoteCloser(c, es, i, start)) return
  // C2-W-099: the shifted character is one of the source run, which may go on in the text nodes behind `e`.
  let holder = e
  let shifted = start + openerShift(a)
  for (let k = i + 1; shifted >= holder.value.length; k++) {
    const next = es[k]
    if (next?.type !== 'text') break
    shifted -= holder.value.length
    holder = next
  }
  if (escapeAt(c, holder, shifted)) {
    const opener = holder.value[shifted]
    if ((opener === BRACKET_OPEN && isChainOpener(a)) || (opener === CODE_MARK && CODE_END_TYPES.has(a.type))) {
      c.chains.push([holder, shifted, a])
    }
  } else if (!escapeAt(c, e, start)) c.losses.push([e, 'value'])
}

/**
 * C2-W-125, case eight: a text `^[` whose span keeps a caret pair of the tree ordinary (C2-I-089) stays bare, and the
 * bare `]` that closed it early takes the backslash. Each round reaches the next such `]` in turn.
 */
export function escapeEarlyNoteCloser(c: Check, es: readonly Node[], i: number, start: number): boolean {
  const value = (es[i] as TextNode).value
  // The `[` of the opener can start the next text node of a supplied tree.
  const split = start + 1 === value.length
  const bracket = split ? es[i + 1]?.type === 'text' && (es[i + 1] as TextNode).value[0] : value[start + 1]
  if (value[start] !== NOTE_PREFIX || bracket !== BRACKET_OPEN || !caretPairBehind(c, es, i)) return false
  if (c.notesDone.get(es[i] as TextNode)?.has(start) === true) return true
  const closer = split ? earlyNoteCloser(c, es, i + 1, 1) : earlyNoteCloser(c, es, i, start + 2)
  if (closer === null || !escapeCloserOf(c, closer)) return false
  c.earlyCloser = true
  laterNoteClosers(c, es, i, start + 2)
  return true
}

function caretPairBehind(c: Check, es: readonly Node[], at: number): boolean {
  const { caretPairs } = c.w
  if (caretPairs === null) return es.slice(at + 1).some((node) => holdsCaretPair(null, node))
  let last = c.lastCaretPair.get(es)
  if (last === undefined) {
    last = es.length - 1
    while (last >= 0 && !holdsCaretPair(caretPairs, es[last]!)) last--
    c.lastCaretPair.set(es, last)
  }
  return last > at
}

export function escapeCloserOf(c: Check, [text, at]: [TextNode, number]): boolean {
  if (!escapeAt(c, text, at)) return false
  c.closers.add(c.escapes[c.escapes.length - 1]!)
  return true
}

/**
 * C2-W-088: the round escapes for every note its parse reports, also those the comparison does not reach behind a
 * node that did not form. So each later text `^[` before a caret pair takes its early closer in the same round.
 */
export function laterNoteClosers(c: Check, es: readonly Node[], i: number, from: number): void {
  for (let k = i; k < es.length; k++) {
    const text = es[k]!
    if (text.type !== 'text' || !caretPairBehind(c, es, k)) continue
    for (let at = text.value.indexOf(NOTE_OPEN, k === i ? from : 0); at >= 0; at = text.value.indexOf(NOTE_OPEN, at + 2)) {
      if (isEscaped(c, text, at) || isEscaped(c, text, at + 1)) continue
      const closer = earlyNoteCloser(c, es, k, at + 2)
      if (closer === null || !escapeCloserOf(c, closer)) continue
      const done = c.notesDone.get(text) ?? new Set<number>()
      c.notesDone.set(text, done.add(at))
    }
  }
}

/** The bare `]` of the text from `es[i]` at `from` on that no bare `[` there pairs with, or null. */
export function earlyNoteCloser(c: Check, es: readonly Node[], i: number, from: number): [TextNode, number] | null {
  const open = { depth: 0 }
  // A node of the tree between, as a strong, a code span or a link, holds no bracket of the note.
  for (let k = i; k < es.length; k++) {
    const text = es[k]!
    const at = text.type === 'text' ? unpairedCloser(c, text, k === i ? from : 0, open) : -1
    if (at >= 0) return [text as TextNode, at]
  }
  return null
}

export function unpairedCloser(c: Check, text: TextNode, from: number, open: { depth: number }): number {
  for (let at = from; at < text.value.length; at++) {
    const char = text.value[at]
    if (!isBracketMark(char) || isEscaped(c, text, at)) continue
    if (char === BRACKET_OPEN) open.depth++
    else if (open.depth-- === 0) return at
  }
  return -1
}

/**
 * Whether the construct `a` forms from a bracket whatever lies between it and its closer: an inline
 * link, image, span or inline footnote, which a closer takes from the nearest bare bracket before it,
 * and a footnote reference, whose label any later `[^` before the closer also gives (C2-I-076,
 * C2-I-087). A reference does not: the escaped bracket changes its label, or the bracket of a full
 * reference's label starts a run the round escapes (carve#6681).
 */
export function isChainOpener(a: Node): boolean {
  if (a.type === 'footnote_ref') return true
  if (!CHAIN_OPENERS.has(a.type)) return false
  return !('key' in a && a.key !== undefined)
}

/** Whether the content of `node`, its text or the alternative text of an image, holds `]`, which may close a bracket of it. */
export function holdsCloser(node: Node): boolean {
  if (node.type === 'image' && node.alt?.includes(BRACKET_CLOSE) === true) return true
  return childNodes(node).some((child) => (child.type === 'text' ? child.value.includes(BRACKET_CLOSE) : holdsCloser(child)))
}

/**
 * The bracket at `at` of the text `node` opened the construct `a`, which `isChainOpener` names.
 * Once it is escaped, another bare bracket of the same run forms the same construct with the same
 * closer, so the procedure of C2-W-088 escapes the brackets of the run one per parse, and they are
 * placed in one round. A closer takes the nearest open bracket before it, so the brackets of the
 * run before it form in turn. The brackets behind it were open but past the depth limit of 200
 * where no `]` of the content closes them (C2-I-118), and they form in turn too. The label of a
 * footnote reference holds every later `[^` of the run, and it forms only from those.
 */
export function escapeBrackets(c: Check, node: TextNode, at: number, a: Node): void {
  const value = node.value
  const [start, end] = bracketRun(value, at)
  // The closer stands in this text: one in a later node, such as a code span, can be taken from it by another construct.
  if (!value.includes(BRACKET_CLOSE, end)) return
  if (a.type === 'footnote_ref') return escapeLabels(c, node, at, end)
  // Only a bracket with the sigil of this one opens the same construct, and a bare `[^` opens no bracket pair (C2-I-087).
  // A `]` of the content pairs with a bracket the round escapes, and the freed `]` takes the next bracket (carve#6681).
  if (holdsCloser(a)) return
  const sigil = sigilOf(value, at)
  const opens = (k: number): boolean => sigilOf(value, k) === sigil && (sigil === NOTE_PREFIX || value[k + 1] !== LABEL_MARK)
  for (let k = at - 1; k >= start; k--) {
    if (value[k] !== BRACKET_OPEN) continue
    if (!opens(k)) break
    escapeAt(c, node, k)
  }
  for (let k = at + 1; k < end; k++) {
    if (value[k] !== BRACKET_OPEN) continue
    if (!opens(k)) return
    escapeAt(c, node, k)
  }
}

/** The image or footnote sigil glued before the bracket at `at`, or none. */
export function sigilOf(value: string, at: number): string {
  const before = value[at - 1]
  return isBracketPrefix(before) ? before : ''
}

/** The start and the end of the run of brackets around `at`, each with an image or footnote sigil at most. */
export function bracketRun(value: string, at: number): [number, number] {
  const inRun = (k: number): boolean => value[k] === BRACKET_OPEN || (isBracketPrefix(value[k]) && value[k + 1] === BRACKET_OPEN)
  let start = at
  while (start > 0 && inRun(start - 1)) start--
  let end = at + 1
  while (end < value.length && inRun(end)) end++
  return [start, end]
}

/** The `[^` behind the footnote reference at `at`, up to the run end `end`, each with more of the run behind it for a label (C2-I-079). */
export function escapeLabels(c: Check, node: TextNode, at: number, end: number): void {
  const value = node.value
  for (let k = at + 1; k < end; k++) {
    if (value[k] !== BRACKET_OPEN) continue
    if (value[k + 1] !== LABEL_MARK || k + 2 >= end) return
    escapeAt(c, node, k)
  }
}

// The constructs a backtick run opens, alone or behind `!` or `$` (C2-I-014, C2-I-018).

export interface BacktickIndex {
  offsets: Map<number, number>
  lastBare: number
}

/** C2-W-088: source offsets and the last bare backtick, read once for all chains in a comparison. */
export function backtickIndex(source: string, wanted: number[]): BacktickIndex {
  const offsets = new Map<number, number>()
  const bytes = [...new Set(wanted)].sort((a, b) => a - b)
  let next = 0
  let byte = 0
  let slashes = 0
  let lastBare = -1
  for (let at = 0; at < source.length;) {
    const units = isSecondHalf(source, at + 1) ? 2 : 1
    const width = units === 2 ? 4 : unitBytes(source, at)
    while (next < bytes.length && bytes[next]! < byte + width) offsets.set(bytes[next++]!, at)
    const char = source[at]
    if (char === CODE_MARK && slashes % 2 === 0) lastBare = at
    slashes = char === ESCAPE_MARK ? slashes + 1 : 0
    byte += width
    at += units
  }
  while (next < bytes.length) offsets.set(bytes[next++]!, source.length)
  return { offsets, lastBare }
}

/** C2-W-088: each equal-length run before the last one becomes the next opener when the one before it is escaped. */
export function escapeFollowingRuns(c: Check, node: TextNode, from: number, width: number): void {
  const value = node.value
  const starts: number[] = []
  for (let start = value.indexOf(CODE_MARK, from); start >= 0;) {
    let end = start + 1
    while (value[end] === CODE_MARK) end++
    if (end - start !== width) return
    starts.push(start)
    start = value.indexOf(CODE_MARK, end)
  }
  for (let at = 0; at + 1 < starts.length; at++) escapeAt(c, node, starts[at]!)
}

/**
 * The backtick at `at` of the text `node` opened the code span `a`, which has no closing run: no
 * bare backtick stands behind its run in the written group. Escaped, the shorter run behind it
 * opens a span to the same end, which changes nothing before it, so the procedure of C2-W-088
 * escapes each backtick of the run in turn (C2-I-017). They are placed in one round.
 */
export function escapeBackticks(c: Check, node: TextNode, at: number, a: Node, index: BacktickIndex | null): void {
  const source = c.source
  const value = node.value
  let run = at
  while (value[run] === CODE_MARK) run++
  if (source === null) return
  if (a.pos === undefined || index === null) {
    escapeFollowingRuns(c, node, run, run - at)
    return
  }
  let start = source.indexOf(CODE_MARK, index.offsets.get(a.pos.startOffset) ?? source.length)
  if (start < 0) return
  const end = start + run - at
  while (start < end && source[start] === CODE_MARK) start++
  if (start !== end || source[end] === CODE_MARK) return
  if (index.lastBare >= end) return
  for (let k = at + 1; k < run; k++) escapeAt(c, node, k)
}

/** Extends the escapes of `chains` that this round places by the escapes the procedure would place behind each, one per parse. */
export function extendChains(c: Check): void {
  if (c.chains.length === 0) return
  const placed = new Map<TextNode, Set<number>>()
  for (const [node, at] of c.escapes) placed.set(node, (placed.get(node) ?? new Set()).add(at))
  const backticks = c.chains.filter(([node, at, a]) => placed.get(node)?.has(at) === true && node.value[at] === CODE_MARK &&
    a.pos !== undefined)
  const offsets = backticks.flatMap(([, , a]) => a.pos === undefined ? [] : [a.pos.startOffset])
  const index = c.source === null || offsets.length === 0 ? null : backtickIndex(c.source, offsets)
  for (const [node, at, a] of c.chains) {
    if (placed.get(node)?.has(at) !== true) continue
    if (node.value[at] === CODE_MARK) escapeBackticks(c, node, at, a, index)
    else escapeBrackets(c, node, at, a)
  }
}
