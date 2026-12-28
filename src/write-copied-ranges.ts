// C2-W-117: the writer copies the source of a citation, and what it reads as is no node of the tree. This finds where the
// copied sources stand in a written one, so that a link of the tree is told from one that they give.
import { foldLabel } from './ast-attributes.ts'
import { type DocumentNode, forEachSlot, type ImageNode, type LinkNode, type Node, SOURCE_ORDER } from './ast.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { INLINE_TYPES, linkKeysOf, shownOf } from './write-live-constructs.ts'
import { ESCAPE_MARK } from './write-tables.ts'

/** A copied source that reads as mentions and text. */
const ONLY_KEYS = /^(?:\[[@\p{L}\p{N} ;,.-]*\]|[@\p{L}\p{N} ;,.-]*)$/u

/** What a line break in a value can become: a break with the marks of the containers around it. */
const BLANK = /\s/u
const LINE_START = /[\s>]/u

/** How far behind the last piece the next one can start, but for the pieces left out between them. */
const REACH = 1024

/** The same for a tooltip or an attribute: one that is not written must not be found in a later text. */
const BESIDE = 16

/** How many characters a search may read for each one of the source, so that the cost stays linear. */
const EFFORT = 16

/** A target belongs to the link or image `node` of the tree. */
type Kind = 'copied' | 'target' | 'beside' | 'other'

interface Token {
  value: string
  kind: Kind
  node: Node
}

/** A block can start with a copied source and still be the one of the tree. */
function isCopyable(node: Node): boolean {
  return INLINE_TYPES.has(node.type) || node.type === 'link_reference_definition'
}

type Pointing = LinkNode | ImageNode

function isPointing(node: Node): node is Pointing {
  return node.type === 'link' || node.type === 'image'
}

/** How the target of `node` is written, or nothing for a shortcut reference. */
function targetOf(node: Pointing): string {
  if (node.key === undefined) return `](${(node.type === 'link' ? node.href : node.src) ?? ''}`
  return node.refForm === 'shortcut' ? '' : `][${node.refForm === 'full' ? node.key : ''}`
}

/** What `node` writes in front of its children. */
function leadOf(node: Node): string {
  if (node.type === 'link_reference_definition') return `[${node.key}]: ${node.href}`
  return node.type === 'comment' ? node.value : shownOf(node)
}

/** What the writer puts into the source of `document` as it is, but for backslashes, in the order of the source. */
function tokensOf(document: DocumentNode): Token[] {
  const tokens: Token[] = []
  const add = (node: Node, value: string, kind: Kind = 'other'): void => { if (value !== '') tokens.push({ value, kind, node }) }
  const addAttributes = (node: Node): void => {
    const { attrs } = node
    if (attrs === undefined || node.type === 'text') return
    const { id, classes = [], keyValues = [] } = attrs
    if (id !== undefined) add(node, `#${id}`, 'beside')
    for (const name of classes) add(node, `.${name}`, 'beside')
    for (const value of keyValues.flat()) add(node, value, 'beside')
  }
  const enter = (node: Node): void => {
    const isInline = INLINE_TYPES.has(node.type)
    if (!isInline) addAttributes(node)
    add(node, leadOf(node), node.type === 'citation_group' ? 'copied' : 'other')
    if (node.type !== 'citation_group') {
      forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(enter) }, SOURCE_ORDER, document.extensions)
    }
    if (isPointing(node)) add(node, targetOf(node), 'target')
    // The definition of a reference writes its tooltip.
    if ('tooltip' in node && !(isPointing(node) && node.key !== undefined)) add(node, node.tooltip ?? '', 'beside')
    if (isInline) addAttributes(node)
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

  /** The range of the first `value` that starts from `from` up to `to`. */
  find(value: string, from: number, to: number): [start: number, end: number] | undefined {
    const near = this.source.slice(from, to + 1)
    const first = value.charAt(0)
    for (let at = near.indexOf(first); at >= 0 && this.left > 0; at = near.indexOf(first, at + 1)) {
      const start = from + at
      const end = this.source.startsWith(value, start) ? start + value.length : this.endOf(value, start)
      if (end !== undefined) return [start, end]
    }
    this.left -= near.length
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

/** Where the nodes of a source come from, where a citation of the tree copies its own source into it. */
export interface Origins {
  isCopied(node: Node): boolean
  /** The link or image of the tree whose target `node` has, where that is known. */
  ownerOf(node: Node): Node | undefined
}

export const NO_COPIES: Origins = { isCopied: () => false, ownerOf: () => undefined }

interface Range {
  start: number
  end: number
  kind: Kind
  node: Node
}

/** Where the copied sources and the targets of `tokens` stand in `source`, in its order. */
function rangesOf(tokens: readonly Token[], source: string): Range[] {
  const search = new Search(source)
  const ranges: Range[] = []
  let from = 0
  let reach = REACH
  for (const { value, kind, node } of tokens) {
    // The blanks at the ends of a value can be dropped with its line.
    const own = value.trim()
    if (own === '') continue
    const range = search.find(own, from, from + (kind === 'beside' ? BESIDE : reach))
    if (range === undefined && kind === 'beside') continue
    if (range === undefined) {
      reach += 2 * own.length
      continue
    }
    from = range[1]
    reach = REACH
    if (kind === 'copied' || kind === 'target') ranges.push({ start: range[0], end: range[1], kind, node })
  }
  return ranges
}

/** Reads the origins of the nodes in the parse of `source`, a write of `document` whose citations have the sources `copied`. */
export function originsOf(document: DocumentNode, copied: ReadonlySet<string>, source: string): Origins {
  return canCopyLinks(document, copied) ? new CopiedRanges(rangesOf(tokensOf(document), source), source) : NO_COPIES
}

class CopiedRanges implements Origins {
  private readonly ranges: readonly Range[]
  private readonly cursor: ByteCursor

  constructor(ranges: readonly Range[], source: string) {
    this.ranges = ranges
    this.cursor = new ByteCursor(source)
  }

  /** The last range that starts at or before `at`. */
  private lastAt(at: number): Range | undefined {
    let [low, high] = [0, this.ranges.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((this.ranges[middle]?.start ?? Infinity) <= at) low = middle + 1
      else high = middle
    }
    return this.ranges[low - 1]
  }

  private isCopiedAt(at: number): boolean {
    const range = this.lastAt(at)
    return range?.kind === 'copied' && range.end > at
  }

  /** The offsets of the first and the last character of `node`. */
  private endsOf({ pos }: Node): [start: number, last: number] | undefined {
    return pos && [this.cursor.stringOffset(pos.startOffset), this.cursor.stringOffset(pos.endOffset) - 1]
  }

  /** The last range in `node`, which holds its target: a copied bracket can open a link that ends in a target of the tree. */
  private targetIn(node: Node): Range | undefined {
    const ends = isPointing(node) ? this.endsOf(node) : undefined
    const range = ends && this.lastAt(ends[1])
    return ends && range && range.end > ends[0] ? range : undefined
  }

  ownerOf(node: Node): Node | undefined {
    const range = this.targetIn(node)
    return range?.kind === 'target' ? range.node : undefined
  }

  isCopied(node: Node): boolean {
    const ends = isCopyable(node) ? this.endsOf(node) : undefined
    if (ends === undefined) return false
    if (!isPointing(node)) return ends.some((at) => this.isCopiedAt(at))
    const target = this.targetIn(node)
    if (target?.kind === 'target') return false
    return node.key === undefined ? target !== undefined : ends.some((at) => this.isCopiedAt(at))
  }
}
