// C2-W-016: a line of one CR reads back as a blank line, which starts no paragraph and holds no text. So does a soft break
// that is alone in its paragraph.
import { childNodes, isInlineParent, type Node, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { holdsBlankLine } from './write-check-placed.ts'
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

/** Whether a blank line in the content of `node` splits it: two breaks in a row, or a value that holds one. */
function isSplit(node: Node): boolean {
  return isInlineParent(node) && (holdsBlankLine(node) || node.children.some((child, at, { [at - 1]: before }) =>
    (child.type === 'soft_break' && before?.type === 'soft_break') || isSplit(child)))
}

const isBlankParagraph = (node: Node): boolean => isBlankCrParagraph(node) || isEmptyParagraph(node)

/**
 * `es` without the paragraphs of blank lines, which take no block of the parse `as`, so those below meet their own. A
 * paragraph that a blank line splits takes more than one: as many of the blank ones below it stay to meet its others.
 */
export function withoutBlankParagraphs(c: Check, es: readonly Node[], as: readonly Node[]): readonly Node[] {
  if (es.length <= as.length) return es
  let extra = as.length - es.filter((node) => !isBlankParagraph(node)).length
  const split = extra > 0 ? es.findIndex((node) => !isBlankParagraph(node) && isSplit(node)) : es.length
  if (split < 0) return es
  return es.filter((node, at) => {
    if (!isBlankParagraph(node) || (at > split && extra-- > 0)) return true
    if (isBlankCrParagraph(node)) loseBlankCrLines(c, node)
    else loseEmptyParagraph(c, node)
    return false
  })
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
