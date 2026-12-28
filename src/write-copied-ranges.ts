// C2-W-117: the writer copies the source of a citation, and what it reads as is no node of the tree. This finds where the
// copied sources stand in a written one, so that a link of the tree is told from one that they give.
import { foldLabel } from './ast-attributes.ts'
import { type DocumentNode, forEachSlot, type ImageNode, type LinkNode, type Node, SOURCE_ORDER } from './ast.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { INLINE_TYPES, linkKeysOf } from './write-live-constructs.ts'
import { ESCAPE_MARK } from './write-tables.ts'

/** A copied source that reads as mentions and text. */
const ONLY_KEYS = /^(?:\[[@\p{L}\p{N} ;,.-]*\]|[@\p{L}\p{N} ;,.-]*)$/u

/** What a line break in a value can become: a break with the marks of the containers around it. */
const BLANK = /\s/u
const LINE_START = /[\s>]/u

/** How many characters a search may read for each one of the source, so that the cost stays linear. */
const EFFORT = 16

/** A target ends the link or image of the tree that it stands in. */
type Kind = 'copied' | 'target' | 'other'

interface Token {
  value: string
  kind: Kind
}

/** A block can start with a copied source and still be the one of the tree. */
function isCopyable(node: Node): boolean {
  return INLINE_TYPES.has(node.type) || node.type === 'link_reference_definition'
}

function isInlineLink(node: Node): node is LinkNode | ImageNode {
  return (node.type === 'link' || node.type === 'image') && node.key === undefined
}

/** What the writer puts into the source of `document` as it is, but for backslashes, in the order of the source. */
function tokensOf(document: DocumentNode): Token[] {
  const tokens: Token[] = []
  const add = (value: string, kind: Kind = 'other'): void => { if (value !== '') tokens.push({ value, kind }) }
  const enter = (node: Node): void => {
    if (node.type === 'citation_group') return add(node.raw, 'copied')
    if (node.type === 'text' || node.type === 'code') return add(node.value)
    forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(enter) }, SOURCE_ORDER, document.extensions)
    if (isInlineLink(node)) add(`](${(node.type === 'link' ? node.href : node.src) ?? ''}`, 'target')
  }
  enter(document)
  return tokens
}

/** Whether one of the sources `copied` in `document` can give a link, an image, a reference or a definition. */
function canCopyLinks(document: DocumentNode, copied: ReadonlySet<string>): boolean {
  if (copied.size === 0) return false
  const keys = linkKeysOf(document)
  return [...copied].some((value) => !ONLY_KEYS.test(value) || keys.has(foldLabel(value.slice(1, -1))))
}

class Search {
  private left: number
  private readonly source: string

  constructor(source: string) {
    this.source = source
    this.left = EFFORT * source.length
  }

  /** The range of the first `value` at or after `from`. */
  find(value: string, from: number): [start: number, end: number] | undefined {
    const first = value.charAt(0)
    if (BLANK.test(first)) return undefined
    for (let start = this.source.indexOf(first, from); start >= 0 && this.left > 0; start = this.source.indexOf(first, start + 1)) {
      const end = this.endOf(value, start)
      if (end !== undefined) return [start, end]
    }
    // A value that is not there must not cost a walk to the end of the source each time.
    this.left -= this.source.length - from
    return undefined
  }

  private endOf(value: string, start: number): number | undefined {
    const { source } = this
    let end = start
    for (let at = 0; at < value.length; at++) {
      this.left--
      const letter = value.charAt(at)
      if (BLANK.test(letter)) {
        while (end < source.length && LINE_START.test(source.charAt(end))) end++
      } else if (source[end] === letter) end++
      else if (source[end] === ESCAPE_MARK && source[end + 1] === letter) end += 2
      else return undefined
    }
    return end
  }
}

export type IsCopied = (node: Node) => boolean

export const NEVER: IsCopied = () => false

interface Range {
  start: number
  end: number
  kind: Kind
}

/** Where the copied sources and the targets of `tokens` stand in `source`, in its order. */
function rangesOf(tokens: readonly Token[], source: string): Range[] {
  const search = new Search(source)
  const ranges: Range[] = []
  let from = 0
  for (const { value, kind } of tokens) {
    // The blanks at the ends of a value can be dropped with its line.
    const range = search.find(value.trim(), from)
    if (range === undefined) continue
    from = range[1]
    if (kind !== 'other') ranges.push({ start: range[0], end: range[1], kind })
  }
  return ranges
}

/**
 * Tells which nodes of the parse of `source`, a write of `document`, come from the source of a citation. `copied` holds
 * these sources.
 */
export function copiedIn(document: DocumentNode, copied: ReadonlySet<string>, source: string): IsCopied {
  if (!canCopyLinks(document, copied)) return NEVER
  const ranges = rangesOf(tokensOf(document), source)
  /** The last range that starts at or before `at`. */
  const lastAt = (at: number): Range | undefined => {
    let [low, high] = [0, ranges.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((ranges[middle]?.start ?? Infinity) <= at) low = middle + 1
      else high = middle
    }
    return ranges[low - 1]
  }
  const isCopiedAt = (at: number): boolean => {
    const range = lastAt(at)
    return range?.kind === 'copied' && range.end > at
  }
  const cursor = new ByteCursor(source)
  return (node) => {
    if (node.pos === undefined || !isCopyable(node)) return false
    const start = cursor.stringOffset(node.pos.startOffset)
    const last = cursor.stringOffset(node.pos.endOffset) - 1
    if (!isInlineLink(node)) return isCopiedAt(start) || isCopiedAt(last)
    // A copied bracket can open a link that ends in a target of the tree, and a text can close one with a copied target.
    const range = lastAt(last)
    return range?.kind === 'copied' && range.end > start
  }
}
