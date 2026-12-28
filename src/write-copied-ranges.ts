// C2-W-117: the writer copies the source of a citation, and what it reads as is no node of the tree. This finds where the
// copied sources stand in a written one, so that a link of the tree is told from one that they give.
import { pushAll } from './arrays.ts'
import { foldLabel } from './ast-attributes.ts'
import { type DocumentNode, forEachSlot, type ImageNode, type LinkNode, type Node, SOURCE_ORDER } from './ast.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { INLINE_TYPES, linkKeysOf, shownOf } from './write-live-constructs.ts'
import { hasInlineSource, sourceForm } from './write-source-places.ts'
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

/** What can stand between two values: marks, blanks and the names of extensions. */
const MARKS = /^(?::[\p{L}\p{N}_.-]+\[|[^\p{L}\p{N}])*$/u

/** How many characters a search may read for each one of the source, so that the cost stays linear. */
const EFFORT = 16

/** A target belongs to the link or image `node` of the tree. */
type Kind = 'copied' | 'form' | 'reported' | 'target' | 'beside' | 'other'

interface Token {
  value: string
  kind: Kind
  node: Node
  /** How many of the next tokens belong to what is written where this one is not. */
  instead?: number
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

/** Tells how the source form of an inline extension is searched, or that it is not. */
type FormKind = (node: Node) => 'form' | 'reported' | undefined

/** The tokens of a node and those below it: from the index `from` up to `to`. */
interface TokenSpan {
  from: number
  to: number
}

/** What the writer puts into the source of `document` as it is, but for backslashes, in the order of the source. */
function tokensOf(document: DocumentNode, formKind: FormKind = () => undefined, spans?: Map<Node, TokenSpan>): Token[] {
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
  const addForm = (node: Node, kind: Kind): Token | undefined => {
    if (!hasInlineSource(node) || node.source === undefined) return undefined
    const token: Token = { value: sourceForm(node.source), kind, node }
    tokens.push(token)
    return token
  }
  const addContent = (node: Node): void => {
    const kind = hasInlineSource(node) ? formKind(node) : undefined
    const form = kind === undefined ? undefined : addForm(node, kind)
    if (form !== undefined) {
      const { length } = tokens
      if (kind === 'reported' && node.type === 'inline_extension') (node.fallback ?? node.children).forEach(enter)
      form.instead = tokens.length - length
    } else if (node.type !== 'citation_group') {
      forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(enter) }, SOURCE_ORDER, document.extensions)
    }
  }
  const enter = (node: Node): void => {
    const isInline = INLINE_TYPES.has(node.type)
    const from = tokens.length
    if (!isInline) addAttributes(node)
    add(node, leadOf(node), node.type === 'citation_group' ? 'copied' : 'other')
    addContent(node)
    if (isPointing(node)) add(node, targetOf(node), 'target')
    // The definition of a reference writes its tooltip.
    if ('tooltip' in node && !(isPointing(node) && node.key !== undefined)) add(node, node.tooltip ?? '', 'beside')
    if (isInline) addAttributes(node)
    // A node that stands twice has no place of its own.
    spans?.set(node, spans.has(node) ? { from: 0, to: -1 } : { from, to: tokens.length })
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

/** The start of the texts in `tokens` from the index `from` on. */
function textFrom(tokens: readonly Token[], from: number, limit: number): string {
  let text = ''
  for (let at = from; tokens[at]?.node.type === 'text' && text.length < limit; at++) text += tokens[at]?.value.slice(0, limit) ?? ''
  return text
}

const LEADING_MARKS = /^[^\p{L}\p{N}]+/u

/**
 * Whether the source of the reported extension at the index `at` is not in `source`, where `range` holds an equal one that
 * belongs to a node behind it. Then its fallback or the text behind it stands in the `gap` in front of that one.
 */
function isLeftOut(tokens: readonly Token[], at: number, own: string, gap: string, isBehind: (text: string) => boolean): boolean {
  if (!MARKS.test(gap)) return true
  const { instead = 0 } = tokens[at] ?? {}
  const between = gap.replaceAll(ESCAPE_MARK, '')
  const fallback = tokens.slice(at + 1, at + 1 + instead).map(({ value }) => value).join('').trim()
  if (fallback !== '') return between.includes(fallback)
  const text = textFrom(tokens, at + 1 + instead, own.length + BESIDE)
  const found = text.indexOf(own)
  const lead = found < 0 ? LEADING_MARKS.exec(text)?.[0] ?? '' : text.slice(0, found)
  // Blanks and marks of another line or cell belong to blocks.
  if (lead !== '' && !/[\n|]/u.test(between) && between.includes(lead)) return true
  return found >= 0 && !isBehind(text.slice(0, found + own.length).trim())
}

/** Where each of `tokens` stands in `source`, or undefined where it is not found. */
function rangesOf(tokens: readonly Token[], source: string): (Range | undefined)[] {
  const search = new Search(source)
  // The blanks behind the last piece, which are no part of its range.
  let blanks = ''
  const isLost = (at: number, own: string, [start, end]: [number, number]): boolean => {
    const gap = source.slice(from, start)
    return isLeftOut(tokens, at, own, gap.startsWith(blanks) ? gap.slice(blanks.length) : gap,
      (text) => search.find(text, end, end + BESIDE) !== undefined)
  }
  const ranges = Array<Range | undefined>(tokens.length).fill(undefined)
  let from = 0
  let reach = REACH
  let next = 0
  for (const [at, { value, kind, node, instead = 0 }] of tokens.entries()) {
    if (at < next) continue
    // The blanks at the ends of a value can be dropped with its line.
    const own = value.trim()
    if (own === '') {
      blanks += value
      continue
    }
    const isNear = kind === 'beside' || kind === 'reported'
    const range = search.find(own, from, from + (isNear ? BESIDE : reach))
    if (isNear && (range === undefined || (kind === 'reported' && isLost(at, own, range)))) continue
    if (range === undefined) {
      reach += 2 * own.length
      continue
    }
    from = range[1]
    reach = REACH
    blanks = value.slice(value.trimEnd().length)
    next = at + 1 + instead
    ranges[at] = { start: range[0], end: range[1], kind, node }
  }
  return ranges
}

/** Where a copied source stands. */
export type CopyRange = Pick<Range, 'node' | 'start' | 'end'>

const IS_COPY: ReadonlySet<Kind> = new Set(['copied', 'form', 'reported'])
const IS_ORIGIN: ReadonlySet<Kind> = new Set(['copied', 'target'])

function rangesOfKinds(tokens: readonly Token[], source: string, kinds: ReadonlySet<Kind>): Range[] {
  return rangesOf(tokens, source).filter((range): range is Range => range !== undefined && kinds.has(range.kind))
}

/** Where the inline sources that `document` holds stand in `source`. A reported extension can have its fallback there. */
export function copyRanges(document: DocumentNode, source: string, isReported: (node: Node) => boolean): CopyRange[] {
  const tokens = tokensOf(document, (node) => isReported(node) ? 'reported' : 'form')
  return rangesOfKinds(tokens, source, IS_COPY)
}

/** Where the content of a node stands in a source, and the ends of what stands beside it. */
export interface NodeRange {
  start: number
  end: number
  /** The end of what the source holds in front of the node, and the start of what it holds behind it. */
  before: number
  behind: number
  /** Whether all of it is found. */
  isWhole: boolean
}

/** Where the nodes of a tree stand in its source. */
export class NodeRanges {
  private readonly spans = new Map<Node, TokenSpan>()
  private readonly ranges: readonly (Range | undefined)[]
  private readonly before: number[] = []
  private readonly behind: number[] = []
  /** How many tokens in front of each one are missing in the source. */
  private readonly missing: number[] = [0]

  constructor(document: DocumentNode, source: string, isReported: (node: Node) => boolean) {
    const tokens = tokensOf(document, (node) => isReported(node) ? 'reported' : 'form', this.spans)
    this.ranges = rangesOf(tokens, source)
    let end = 0
    this.ranges.forEach((range, at) => {
      this.before.push(end)
      end = range?.end ?? end
      const isMissing = range === undefined && tokens[at]?.value.trim() !== ''
      this.missing.push((this.missing[at] ?? 0) + (isMissing ? 1 : 0))
    })
    this.before.push(end)
    let start = source.length
    for (let at = this.ranges.length; at >= 0; at--) {
      start = this.ranges[at]?.start ?? start
      this.behind[at] = start
    }
  }

  /** The range of `node`, or undefined where nothing of it is found. A node without letters takes the place between its neighbors. */
  of(node: Node): NodeRange | undefined {
    const span = this.spans.get(node)
    if (span === undefined || span.to < 0) return undefined
    const { from, to } = span
    const [start, end, before, behind] = [this.behind[from] ?? 0, this.before[to] ?? 0, this.before[from] ?? 0, this.behind[to] ?? 0]
    const isWhole = this.missing[from] === this.missing[to]
    if (start < end) return { start, end, before, behind, isWhole }
    return isWhole ? { start: behind, end: before, before, behind, isWhole } : undefined
  }
}

/** Whether `document` holds an inline source that can give more than mentions and text. */
export function holdsCopies(document: DocumentNode): boolean {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (hasInlineSource(node) || (node.type === 'citation_group' && !ONLY_KEYS.test(node.raw))) return true
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) }, undefined, document.extensions)
  }
  return false
}

/** Reads the origins of the nodes in the parse of `source`, a write of `document` whose citations have the sources `copied`. */
export function originsOf(document: DocumentNode, copied: ReadonlySet<string>, source: string): Origins {
  return canCopyLinks(document, copied) ? new CopiedRanges(rangesOfKinds(tokensOf(document), source, IS_ORIGIN), source) : NO_COPIES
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
