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

/** The source of `node` as far as it decides which of its lines are blank. */
function lineText(node: Node): string {
  if (node.type === 'text') return node.value
  if (node.type === 'soft_break') return '\n'
  if (node.type === 'hard_break') return 'x\n'
  if (isInlineParent(node)) return `x${node.children.map(lineText).join('')}x`
  // C2-W-016: a code span holds no blank line.
  return 'value' in node && node.type !== 'code' ? `x${node.value}x` : 'x'
}

/** The number of blocks that the blank lines in the content of `node` split it into. */
function partCount(node: Node): number {
  if (!isInlineParent(node)) return 1
  const isBlank = node.children.map(lineText).join('').split('\n').map((line) => /^[ \t\r]*$/u.test(line))
  return Math.max(1, isBlank.filter((blank, at) => !blank && isBlank[at - 1] !== false).length)
}

const isBlankParagraph = (node: Node): boolean => isBlankCrParagraph(node) || isEmptyParagraph(node)

/** `as` without the blocks behind the first that a paragraph of `es` was split into, as far as `as` has more blocks than `es`. */
function withoutSplitParts(es: readonly Node[], as: readonly Node[]): readonly Node[] {
  let extra = as.length - es.length
  if (extra <= 0) return as
  const kept: Node[] = []
  let from = 0
  for (const node of es) {
    const parts = Math.min(extra, partCount(node) - 1)
    kept.push(...as.slice(from, from + 1))
    from += 1 + parts
    extra -= parts
  }
  return kept.concat(as.slice(from))
}

/**
 * `es` without the paragraphs of blank lines, which take no block of the parse `as`, and `as` with one block for each
 * paragraph that a blank line splits, so that the blocks below both meet their own.
 */
export function withoutBlankParagraphs(c: Check, es: readonly Node[], as: readonly Node[]): [readonly Node[], readonly Node[]] {
  const kept = es.filter((node) => !isBlankParagraph(node))
  if (kept.length === es.length) return [es, as]
  const read = withoutSplitParts(kept, as)
  if (es.length <= as.length && read.length === as.length) return [es, as]
  for (const node of es) {
    if (isBlankCrParagraph(node)) loseBlankCrLines(c, node)
    else if (isEmptyParagraph(node)) loseEmptyParagraph(c, node)
  }
  return [kept, read]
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
