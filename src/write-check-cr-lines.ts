// C2-W-016: a line of one CR reads back as a blank line, which starts no paragraph and holds no text.
import { pushReversed } from './arrays.ts'
import { childNodes, type Node, type TextNode } from './ast.ts'
import { CR } from './write-check-openers.ts'
import type { Check } from './write-check-state.ts'

const CR_LINE = /^[ \t]*\r$/u
const LF = 10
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

/** `es` without the paragraphs of blank lines, which take no block of the parse `as`, so those below meet their own. */
export function withoutBlankCrParagraphs(c: Check, es: readonly Node[], as: readonly Node[]): readonly Node[] {
  if (es.length <= as.length || !es.some(isBlankCrParagraph)) return es
  const kept = es.filter((node) => !isBlankCrParagraph(node))
  if (kept.length < as.length) return es
  for (const node of es) if (isBlankCrParagraph(node)) loseBlankCrLines(c, node)
  return kept
}

const LINE_END_CR = /\r[ \t]*$/u

/** The texts of the paragraphs and headings of `root` that end a line, in document order. C2-N-081: an include writes no children. */
function lineEndTexts(root: Node): TextNode[] {
  const texts: TextNode[] = []
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    if (node.type === 'paragraph' || node.type === 'heading') {
      children.forEach((child, at) => {
        const next = children[at + 1]
        if (child.type === 'text' && (next === undefined || next.type === 'soft_break')) texts.push(child)
      })
    } else if (node.type !== 'include') pushReversed(pending, children)
  }
  return texts
}

/**
 * C2-W-117: `block` read back as another block. That loss stands at its first text (C2-W-124), and each later CR at a
 * line end is lost whatever the block reads as.
 */
export function loseLaterCrs(c: Check, block: Node): void {
  for (const text of lineEndTexts(block).slice(1)) if (LINE_END_CR.test(text.value)) c.losses.push([text, 'value'])
}
