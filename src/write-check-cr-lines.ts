// C2-W-016: a line of one CR reads back as a blank line, which starts no paragraph and holds no text. So does a soft break
// that is alone in its paragraph.
import { childNodes, isInlineParent, type Node, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'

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

/** Whether a text in front of other content of `node` holds a line feed, so that a blank line there is reported at `node`. */
function holdsInnerLine(node: Node): boolean {
  return isInlineParent(node) && node.children.some((child, at) =>
    child.type === 'text' && at + 1 < node.children.length && child.value.includes('\n'))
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
  if (aligned.split.size === 0 ? es.length <= as.length : kept.some(holdsInnerLine)) return whole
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
