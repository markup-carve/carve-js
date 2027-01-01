// C2-W-016: a line of one CR reads back as a blank line, which starts no paragraph and holds no text. So does a soft break
// that is alone in its paragraph.
import { pushAll } from './arrays.ts'
import { captionOf, childNodes, isInlineParent, type Node, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'
import { hasLineEndCrs, lineEndCrs } from './write-line-end-cr.ts'
import type { Writer } from './write-state.ts'
import { holdsUndecidedBracket, pairsAcross } from './write-undecided-brackets.ts'

const CR_LINE = /^[ \t]*\r$/u
const VALUE_CR = /\r(?:[ \n]|$)/u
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

function inlinesOf(leaf: Node): Node[] {
  const found: Node[] = []
  const pending = [...childNodes(leaf)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node)
    pushAll(pending, childNodes(node))
  }
  return found
}

const MARKER_OWNERS: ReadonlySet<string> = new Set(['list_item', 'footnote', 'definition_description'])

/** The blocks below `roots`, their captions and the roots themselves, without the inline content. */
function blocksOf(roots: readonly Node[]): Node[] {
  const found: Node[] = []
  const pending = [...roots]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node)
    if (!isInlineParent(node)) pushAll(pending, childNodes(node))
    const caption = captionOf(node)
    if (caption) pending.push(caption)
  }
  return found
}

const endsInCr = (node: Node | undefined): boolean => node?.type === 'text' && node.value.endsWith('\r')

/**
 * Whether a CR ends a line of `node` that is written from a field, such as code, a comment or an alt text. `lineEndCrs` finds
 * those of texts and of line comments in a leaf.
 */
function endsFieldLineInCr(node: Node): boolean {
  if (node.type === 'line') return endsInCr(node.children.at(-1))
  if (node.type === 'text') return false
  if (node.type === 'image' && node.alt?.includes('\r\n')) return true
  return 'value' in node && typeof node.value === 'string' && VALUE_CR.test(node.value)
}

const itemsStayApart = new WeakMap<Writer['topBlocks'], boolean>()

/**
 * Whether the losses of the document leave its lists to their items: each CR that it loses at a line end stands alone behind the
 * marker of its block, no brackets can pair across the leaves, and none waits for the read-back of one group among several.
 */
function keepsItemsApart(topBlocks: Writer['topBlocks'], isAlone: boolean): boolean {
  let isApart = itemsStayApart.get(topBlocks)
  if (isApart === undefined) {
    const roots = [...topBlocks.keys()]
    const blocks = blocksOf(roots)
    const owners = blocks.filter((node) => MARKER_OWNERS.has(node.type))
    const markers = new Set(owners.map((owner) => loneCr(childNodes(owner)[0])))
    const leaves = blocks.filter(isInlineParent)
    const losesOther = !lineEndCrs(roots, new Set()).every((node) => markers.has(node)) || blocks.some(endsFieldLineInCr) ||
      leaves.some((leaf) => inlinesOf(leaf).some(endsFieldLineInCr))
    isApart = !losesOther && !pairsAcross(blocks) && (isAlone || !leaves.some(holdsUndecidedBracket))
    itemsStayApart.set(topBlocks, isApart)
  }
  return isApart
}

/** The first block below `node` that is no quote. */
function firstLeaf(node: Node): Node | undefined {
  let first = childNodes(node)[0]
  while (first?.type === 'block_quote') first = childNodes(first)[0]
  return first
}

const NONE: ReadonlySet<Node> = new Set()

/**
 * C2-W-016, C2-W-124: the first paragraphs of the items in each list of `group` whose first marker stands in front of a CR alone.
 * The line ending takes the CR, and a marker without content opens no list, so the markers below read as text of its paragraph.
 * A quote that starts an item stands for its own first paragraph. None where the document needs its groups compared as usual.
 */
export function belowLostMarkers(w: Pick<Writer, 'lines' | 'topBlocks'>, group: readonly Node[]): ReadonlySet<Node> {
  if (!hasLineEndCrs(w) || !keepsItemsApart(w.topBlocks, group.length === w.topBlocks.size)) return NONE
  const lists = blocksOf(group).filter((node) => node.type === 'list')
    .map((list) => childNodes(list).map(firstLeaf))
  const joined = lists.filter(([first]) => loneCr(first) !== undefined).flat()
  return new Set(joined.filter((first) => first?.type === 'paragraph' && loneCr(first) === undefined) as Node[])
}

export function loseBlankCrLines(c: Check, node: Node): void {
  loseTexts(c, childNodes(node))
}

/** Whether `node` holds nothing but soft breaks and texts without a value, so that it is written as blank lines. */
function isEmptyParagraph(node: Node): boolean {
  return node.type === 'paragraph' && braceBlock(node) === '' &&
    node.children.every((child) => child.type === 'soft_break' || (child.type === 'text' && child.value === ''))
}

/** Whether `node` takes no block of the parse, which has `read` in its place: soft breaks alone, or CRs that meet another block. */
function takesNoBlock(node: Node, read: Node | undefined): boolean {
  if (isBlankCrParagraph(node)) return read?.type !== 'paragraph'
  return isEmptyParagraph(node) && childNodes(node).some(({ type }) => type === 'soft_break')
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

/** `es` without the paragraphs of blank lines, where the parse gives fewer blocks than `es` has. */
export const withReadBlocks = (es: readonly Node[], as: readonly Node[]): readonly Node[] =>
  as.length < es.length ? es.filter((node) => !isBlankParagraph(node)) : es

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
  // A colon run that ends a line block early leaves as many blocks as the tree has, though blank lines take none of them.
  if (es.length <= as.length && aligned.split.size === 0 && !es.some((node, at) => takesNoBlock(node, as[at]))) return whole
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
