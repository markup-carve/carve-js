// C2-W-016: a line of one CR reads back as a blank line, which starts no paragraph and holds no text. So does a soft break
// that is alone in its paragraph.
import { pushAll } from './arrays.ts'
import { childNodes, isInlineParent, type Node, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'
import { hasLineEndCrs, lineEndCrs } from './write-line-end-cr.ts'
import type { Writer } from './write-state.ts'

const CR_LINE = /^[ \t]*\r$/u
const LF = 10
const CR = 13
const BEFORE_CR: ReadonlySet<number> = new Set([9, LF, 32, 62])
const ENCODER = new TextEncoder()

function isBareCr(node: Node | undefined): node is TextNode {
  return node?.type === 'text' && CR_LINE.test(node.value) && node.attrs === undefined && node.lang === undefined
}

/** Where the lines of one CR that start `nodes` end: behind the break of each, or at the end of `nodes`. */
function blankCrEnd(nodes: readonly Node[]): number {
  let at = 0
  for (let node = nodes[at]; isBareCr(node); node = nodes[at]) {
    if (at + 1 === nodes.length) return nodes.length
    if (nodes[at + 1]?.type !== 'soft_break') break
    at += 2
  }
  return at
}

/** Where the first line of `nodes` that reads back starts. */
export function firstReadLine(nodes: readonly Node[]): number {
  const end = blankCrEnd(nodes)
  return end < nodes.length ? end : 0
}

function loseTexts(c: Check, nodes: readonly Node[]): void {
  for (const node of nodes) if (node.type === 'text') c.losses.push([node, 'value'])
}

/** Whether the written line above the paragraph the parse starts with `first` ends in a CR that only blanks or its prefix precede. */
function startsBelowCr(c: Check, first: Node | undefined): boolean {
  if (c.source === null || first?.pos === undefined) return false
  const bytes = c.bytes ??= ENCODER.encode(c.source)
  let at = first.pos.startOffset - 1
  while (at >= 0 && bytes[at] !== LF) at--
  return at > 0 && bytes[at - 1] === CR && (at === 1 || BEFORE_CR.has(bytes[at - 2]!))
}

/** `written` without the first lines of paragraph `owner` that hold one CR, each reported with its value (C2-W-117). */
export function afterBlankCrLines(c: Check, written: readonly Node[], read: readonly Node[], owner: Node): readonly Node[] {
  if (owner.type !== 'paragraph' || owner.attrs !== undefined || written !== owner.children) return written
  const end = blankCrEnd(written)
  if (end === 0 || end === written.length || !startsBelowCr(c, read[0])) return written
  loseTexts(c, written.slice(0, end))
  return written.slice(end)
}

/** Whether every line of `node` holds one CR, so the paragraph reads back as blank lines. */
export function isBlankCrParagraph(node: Node): boolean {
  return node.type === 'paragraph' && node.attrs === undefined && node.children.length > 0 &&
    blankCrEnd(node.children) === node.children.length
}

/** The text of the paragraph `block` where it is one CR alone. */
function loneCr(block: Node | undefined): Node | undefined {
  if (block === undefined || !isBlankCrParagraph(block)) return undefined
  const [text, ...behind] = childNodes(block)
  return behind.length === 0 ? text : undefined
}

/** Adds the lone CRs behind the markers of `list` to `markers`, and the other first paragraphs below a first one to `joined`. */
function noteItems(list: Node, markers: Set<Node>, joined: Set<Node>): void {
  const firsts = childNodes(list).map((item) => childNodes(item)[0])
  const isJoined = loneCr(firsts[0]) !== undefined
  for (const first of firsts) {
    const text = loneCr(first)
    if (text !== undefined) markers.add(text)
    else if (isJoined && first?.type === 'paragraph') joined.add(first)
  }
}

const NONE: ReadonlySet<Node> = new Set()

/**
 * C2-W-016, C2-W-124: the first paragraphs of the items in each list of `group` whose first marker stands in front of a CR alone.
 * The line ending takes the CR, and a marker without content opens no list, so the markers below read as text of its paragraph.
 * None where the group loses a CR elsewhere: the lines of that text are compared as usual.
 */
export function belowLostMarkers(w: Pick<Writer, 'lines'>, group: readonly Node[]): ReadonlySet<Node> {
  if (!hasLineEndCrs(w)) return NONE
  const found = new Set<Node>()
  const markers = new Set<Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isInlineParent(node)) continue
    if (node.type === 'list') noteItems(node, markers, found)
    pushAll(pending, childNodes(node))
  }
  return found.size > 0 && lineEndCrs(group, new Set()).every((text) => markers.has(text)) ? found : NONE
}

export function loseBlankCrLines(c: Check, node: Node): void {
  loseTexts(c, childNodes(node))
}

/** Whether `node` holds nothing but soft breaks and texts without a value, so that it is written as blank lines. */
function isEmptyParagraph(node: Node): boolean {
  return node.type === 'paragraph' && braceBlock(node) === '' &&
    node.children.every((child) => child.type === 'soft_break' || (child.type === 'text' && child.value === ''))
}

const BLANK_LINE = /^[ \t]*\r?$/u

type WriteContent = (node: Node & { children: Node[] }) => string

/** The number of blocks that the blank lines in the written content of `node` split it into. */
function partCount(node: Node, write: WriteContent): number {
  if (!isInlineParent(node)) return 1
  const isBlank = write(node).split('\n').map((line) => BLANK_LINE.test(line))
  return Math.max(1, isBlank.filter((blank, at) => !blank && isBlank[at - 1] !== false).length)
}

const isBlankParagraph = (node: Node): boolean => isBlankCrParagraph(node) || isEmptyParagraph(node)

/** Two lists of blocks that meet in order. */
export interface AlignedBlocks {
  readonly es: readonly Node[]
  readonly as: readonly Node[]
  /** The blocks that a blank line split off a paragraph, with the block of `as` they stand behind in front. */
  readonly split: ReadonlyMap<Node, readonly Node[]>
}

/** `es` and `as` without the blocks that a blank line split off a paragraph, as far as `as` has more blocks than `es`. */
function withoutSplitParts(es: readonly Node[], as: readonly Node[], write: WriteContent): AlignedBlocks {
  const split = new Map<Node, readonly Node[]>()
  let extra = as.length - es.length
  if (extra <= 0) return { es, as, split }
  const read: Node[] = []
  let from = 0
  for (const node of es) {
    const first = as[from]
    if (first === undefined) break
    const behind = extra > 0 ? Math.min(extra, partCount(node, write) - 1) : 0
    if (behind > 0) split.set(first, as.slice(from, from + 1 + behind))
    read.push(first)
    from += 1 + behind
    extra -= behind
  }
  return { es, as: read.concat(as.slice(from)), split }
}

/**
 * `es` without the paragraphs of blank lines, which take no block of the parse `as`, and `as` with one block for each
 * paragraph that a blank line splits, so that the blocks below both meet their own.
 */
export function withoutBlankParagraphs(c: Check, es: readonly Node[], as: readonly Node[], write: WriteContent): AlignedBlocks {
  const kept = es.filter((node) => !isBlankParagraph(node))
  const whole: AlignedBlocks = { es, as, split: new Map() }
  if (kept.length === es.length) return whole
  const aligned = withoutSplitParts(kept, as, write)
  if (es.length <= as.length && aligned.split.size === 0) return whole
  for (const node of es) {
    if (isBlankCrParagraph(node)) loseBlankCrLines(c, node)
    else if (isEmptyParagraph(node)) loseEmptyParagraph(c, node)
  }
  return aligned
}

/**
 * The first child of `node` stands for its loss, beside each break (C2-W-117), or a child that has a report already.
 * Without children it is lost itself.
 */
function loseEmptyParagraph(c: Check, node: Node): void {
  if (c.w.lost.has(node)) return
  const children = childNodes(node)
  const isReported = children.some((child) => c.w.lost.has(child))
  const lost = children.filter(({ type }, at) => type === 'soft_break' || (at === 0 && !isReported))
  for (const part of children.length > 0 ? lost : [node]) c.losses.push([part, null])
}
