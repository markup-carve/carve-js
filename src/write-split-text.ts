// C2-W-117, C2-W-124: a text over a blank line ends its block in the source. The text loses its value then. The block
// around it is no loss, and no node behind the text that the source still holds.
import { buildSource } from './ast-blocks.ts'
import { pushAll } from './arrays.ts'
import { foldLabel } from './ast-attributes.ts'
import {
  childNodes, type CitationGroupNode, type CodeNode, type CommentNode, type DocumentNode, forEachSlot, isBlockParent, isBreak,
  isInlineParent, type Node, nodeAt, type TextNode,
} from './ast.ts'
import { treeListKey } from './ast-json.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { type NodeRange, NodeRanges } from './write-copied-ranges.ts'
import { formKindOf, leftOutOf } from './write-live-copied.ts'
import { attributeKeys, holdsCommentOpener, INLINE_TYPES } from './write-live-constructs.ts'
import { holdsNothing, omittedPair, writesFallback } from './write-pairs.ts'
import { combineStats } from './write-code-line-feed.ts'
import { hasInlineSource } from './write-source-places.ts'
import { isUnmarked } from './write-split-lines.ts'
import { withJoinedReports, withKeptLinks } from './write-lost-links.ts'
import { unreportedLineEnds, withoutFieldsOfLostBreaks } from './write-lost-breaks.ts'
import { unreportedComments } from './write-lost-comments.ts'
import { unreportedEmptyTexts } from './write-empty-texts.ts'
import { unreportedParts } from './write-lost-parts.ts'
import { unreportedNames } from './write-lost-names.ts'
import { lossOf } from './write-state.ts'
import { withoutStandingBlocks } from './write-standing-blocks.ts'
import { ESCAPE_MARK } from './write-tables.ts'

const STRUCTURE = 'structure-unspellable'
const BLANK_LINE = /\n[ \t\r]*\n/u

/** The fields that tell a node from another one of its type, beside its name and its destination. */
const FIELDS = ['type', 'target', 'kind', 'key', 'format', 'display', 'value']

/** The types that the writer joins, copies or writes as text, so their losses are named elsewhere. */
const NAMED_ELSEWHERE: ReadonlySet<string> = new Set([
  'text', 'soft_break', 'hard_break', 'non_breaking_space', 'smart_punctuation', 'comment', 'code', 'math', 'raw_inline',
  'citation_group', 'citation', 'abbreviation', 'footnote_ref', 'small_caps', 'ruby', 'ruby_pair',
])

/** Tells a node from another one of its type. The definitions of the source give the `destinations` of its references. */
function keyOf(node: Node, destinations: ReadonlyMap<string, string>): string {
  const name = hasInlineSource(node) ? node.source?.name : 'name' in node ? node.name : undefined
  const target = node.type === 'link' ? node.href : node.type === 'image' ? node.src : undefined
  const key = 'key' in node && typeof node.key === 'string' ? foldLabel(node.key) : undefined
  const destination = target ?? (key === undefined ? undefined : destinations.get(key))
  return JSON.stringify([name, destination, attributeKeys(node).sort()]) + JSON.stringify(node, FIELDS)
}

function destinationsIn(read: DocumentNode): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  for (const node of read.children) {
    if (node.type === 'link_reference_definition' && !found.has(foldLabel(node.key))) found.set(foldLabel(node.key), node.href)
  }
  return found
}

/** A node of a tree with its path. */
interface Placed {
  node: Node
  path: string
  /** The node that holds this one in its `children`. */
  above?: Placed | undefined
  inCell?: boolean
  inLine?: boolean
  /** Whether signs stand around it. */
  inMark?: boolean
  /** Whether it is a text that ends its line in a line block or makes a blank line with a break beside it, or that break. */
  isBroken?: boolean
  /** Whether it is a soft break behind another break, which no source gives back. */
  isSecond?: boolean
  /** Whether its source holds a blank line, which ends the block around it. */
  isSplitter?: boolean
}

const ENDS_IN_FEED = /\n[ \t\r]*$/u
const STARTS_WITH_FEED = /^[ \t\r]*\n/u
const BLANKS = /^[ \t\r]*$/u

/** Whether the break `nodes[at]` and the end of the text in front of it are a blank line. */
function endsInBlank(nodes: readonly Node[], at: number): boolean {
  const text = nodes[at - 1]
  return nodes[at]?.type === 'soft_break' && text?.type === 'text' && ENDS_IN_FEED.test(text.value)
}

/** Whether the break `nodes[at]` and the start of the text behind it are a blank line, which an empty text and one more break are too. */
function startsWithBlank(nodes: readonly Node[], at: number): boolean {
  const text = nodes[at + 1]
  if (!isBreak(nodes[at]) || text?.type !== 'text') return false
  return STARTS_WITH_FEED.test(text.value) || (text.value === '' && nodes[at + 2]?.type === 'soft_break')
}

/** Whether only empty texts stand between the break `nodes[at]` and one in front of it. */
function followsBreak(nodes: readonly Node[], at: number): boolean {
  let before = at - 1
  for (let node = nodes[before]; node?.type === 'text' && node.value === ''; node = nodes[before]) before--
  return isBreak(nodes[before])
}

/**
 * Whether `nodes[at]` makes a blank line with its neighbor: as a text, or as a break with content on both sides. The second
 * of two breaks is a loss of its own.
 */
function isBrokenAt(nodes: readonly Node[], at: number): boolean {
  if (nodes[at]?.type === 'text') return startsWithBlank(nodes, at - 1) || endsInBlank(nodes, at + 1)
  const isInner = at > 0 && at < nodes.length - 1
  return isInner && isBreak(nodes[at]) && !followsBreak(nodes, at) && (startsWithBlank(nodes, at) || endsInBlank(nodes, at))
}

const NO_TEXTS: ReadonlySet<number> = new Set()

/** Whether `node` is an extension that writes only blanks, by its fallback. */
function writesBlanks(node: Node): boolean {
  return node.type === 'inline_extension' && writesFallback(node) &&
    (node.fallback ?? []).every((child) => holdsNothing(child) || (child.type === 'text' && BLANKS.test(child.value)))
}

/**
 * The indexes of the nodes of the heading `parent` that make a blank line together, those between the two line feeds too. A
 * soft break can be one of them: the first one stays, as the end of the line of the heading.
 */
function brokenTexts(parent: Node, nodes: readonly Node[]): ReadonlySet<number> {
  if (nodes.length < 2 || parent.type !== 'heading') return NO_TEXTS
  const found = new Set<number>()
  /** The text that ends in a line feed or the break, and the blank texts behind it. */
  let open: number[] = []
  const isLine = (index: number | undefined): boolean => index !== undefined && nodes[index]?.type === 'soft_break'
  // The text beside a break stands for the loss of it.
  const close = (at: number): void => {
    for (const index of isLine(open[0]) ? open.slice(1) : open) found.add(index)
    if (!isLine(at) || open.length > 1) found.add(at)
  }
  nodes.forEach((node, at) => {
    if (holdsNothing(node) || writesBlanks(node)) return
    if (node.type === 'soft_break') {
      if (open.length > 0) close(at)
      open = [at]
      return
    }
    if (node.type !== 'text') {
      open = []
      return
    }
    if (open.length > 0 && STARTS_WITH_FEED.test(node.value)) close(at)
    if (ENDS_IN_FEED.test(node.value)) open = [at]
    else if (open.length > 0 && BLANKS.test(node.value)) open.push(at)
    else open = []
  })
  return found
}

/**
 * Whether the source of `node`, which is no text, holds a blank line: in a value that the writer does not join, or as the
 * second of two breaks in a node with signs.
 */
function isSplitter(node: Node, inMark: boolean, isSecond: boolean): boolean {
  if (node.type === 'soft_break') return inMark && isSecond
  const target = (node.type === 'link' || node.type === 'image') && node.key === undefined
    ? node.type === 'link' ? node.href : node.src : undefined
  const value = node.type === 'raw_inline' || node.type === 'math' ? node.value : node.type === 'symbol' ? node.name
    : node.type === 'image' ? node.alt : undefined
  return [target, value].some((field) => field !== undefined && BLANK_LINE.test(field))
}

/** Whether `node` ends the line of a line block that holds it. */
function endsLine(node: Node): boolean {
  return node.type === 'text' && node.value.includes('\n')
}

/** The written nodes below `root`, the nodes around each one first. */
function placedBelow(document: DocumentNode, root: Placed): Placed[] {
  const found: Placed[] = []
  const pending = [root]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, path } = next
    if (next !== root) found.push(next)
    const below: Placed[] = []
    const inCell = next.inCell === true || node.type === 'table_cell'
    const inLine = next.inLine === true || node.type === 'line'
    const inMark = next.inMark === true || (INLINE_TYPES.has(node.type) && !isUnmarked(node) && node.type !== 'ruby_pair')
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      const above = step === 'children' ? next : undefined
      const broken = inLine || inCell ? NO_TEXTS : brokenTexts(node, children)
      children.forEach((child, at) => {
        const isSecond = child.type === 'soft_break' && followsBreak(children, at)
        const isOpen = !inCell && !inLine
        below.push({ node: child, path: single ? `${path}/${step}` : `${path}/${step}/${at}`, above, inCell, inLine, inMark,
          isBroken: inLine ? endsLine(child) : !inCell && (isBrokenAt(children, at) || (child.type === 'text' && broken.has(at))),
          isSecond, isSplitter: isOpen && (isSplitter(child, inMark, isSecond) || (child.type === 'soft_break' && broken.has(at))) })
      })
    }, undefined, document.extensions)
    pushAll(pending, below.reverse())
  }
  return found
}

function isBlankText(node: Node): node is TextNode {
  return node.type === 'text' && BLANK_LINE.test(node.value)
}

/** A leaf block with a text or another node over a blank line. */
interface SplitLeaf extends Placed {
  nodes: Placed[]
  /** The texts over a blank line. */
  texts: ReadonlySet<Placed>
  /** The nodes around those texts. */
  around: ReadonlySet<Placed>
  /** The nodes around the other nodes over a blank line, whose report stands for the loss of these (C2-W-124). */
  beside: ReadonlySet<Placed>
}

/** The inline parents around each of `nodes`, up to its leaf. */
function placedAround(nodes: Iterable<Placed>): ReadonlySet<Placed> {
  const around = new Set<Placed>()
  for (const { above } of nodes) {
    for (let at = above; at !== undefined && isInlineParent(at.node) && !around.has(at); at = at.above) {
      around.add(at)
      if (!INLINE_TYPES.has(at.node.type)) break
    }
  }
  return around
}

/** The leaves of the tree `all` that a text splits. The source reads as `read`: only a data cell spells a blank line in a text. */
function splitLeaves(all: readonly Placed[], read: readonly Placed[]): SplitLeaf[] {
  const spelled = new Set(read.flatMap(({ node }) => isBlankText(node) ? [node.value] : []))
  const texts = new Set(all.filter(({ node, inCell, isBroken }) => node.type === 'text' && (isBroken === true ||
    (isBlankText(node) && !(inCell === true && spelled.has(node.value))))))
  const around = placedAround(texts)
  const beside = placedAround(all.filter((placed) => placed.isSplitter === true))
  return all.flatMap((placed, at) => {
    if (INLINE_TYPES.has(placed.node.type) || !(around.has(placed) || beside.has(placed))) return []
    let end = at + 1
    while (all[end]?.path.startsWith(`${placed.path}/`) === true) end++
    return [{ ...placed, nodes: all.slice(at + 1, end), texts, around, beside }]
  })
}

interface ReportedLeaf extends SplitLeaf {
  /** Whether each node but the texts is reported. */
  isNamed: boolean
}

/**
 * The other leaves of the tree `all` with a text whose value is reported: it can stand in the source once its escapes do.
 * Where a leaf holds another node without a report, the one of the text can stand for the loss of that node.
 */
function reportedLeaves(all: readonly Placed[], leaves: readonly SplitLeaf[], reported: ReadonlySet<string>): ReportedLeaf[] {
  const settled = new Set(leaves.flatMap(({ nodes }) => nodes.map(({ path }) => `${path}/value`)))
  if (![...reported].some((path) => path.endsWith('/value') && !settled.has(path))) return []
  const split = new Set(leaves.map(({ node }) => node))
  const found: ReportedLeaf[] = []
  let first = 0
  /** The leaf at the place, if no text splits it. */
  let leaf: Placed | undefined
  let hasText = false
  all.forEach((placed, at) => {
    const { node, path } = placed
    if (!INLINE_TYPES.has(node.type)) {
      first = at
      leaf = split.has(node) ? undefined : placed
      hasText = false
      return
    }
    if (leaf === undefined) return
    hasText ||= node.type === 'text' && reported.has(`${path}/value`)
    const next = all[at + 1]
    if (!hasText || (next !== undefined && INLINE_TYPES.has(next.node.type))) return
    const nodes = all.slice(first + 1, at + 1)
    const isNamed = nodes.every((other) => other.node.type === 'text' || reported.has(other.path))
    found.push({ ...leaf, nodes, texts: new Set(), around: new Set(), beside: new Set(), isNamed })
  })
  return found
}

interface ReadNode {
  node: Node
  /** Made when it is first compared. */
  key?: string
  start: number
  end: number
  isTaken: boolean
}

/** How many nodes of the source are compared with one of the tree, so that the cost stays linear. */
const CANDIDATES = 64

const altOf = (node: Node): string | undefined => node.type === 'image' ? node.alt : undefined

/** Nodes of the parse of a source, in its order. */
class ReadNodes {
  private readonly nodes: ReadNode[] = []

  constructor(source: string, nodes: readonly Node[]) {
    const cursor = new ByteCursor(source)
    for (const node of nodes) {
      if (node.type === 'text' || node.pos === undefined) continue
      const start = cursor.stringOffset(node.pos.startOffset)
      this.nodes.push({ node, start, end: node.pos.endOffset, isTaken: false })
    }
    this.nodes.sort((a, b) => a.end - b.end)
    for (const node of this.nodes) node.end = cursor.stringOffset(node.end)
    this.nodes.sort((a, b) => a.start - b.start || b.end - a.end)
  }

  /** Takes the innermost node of the source that stands at `range` and that `isSame` takes for the one of the tree. */
  take(range: NodeRange, isSame: (read: ReadNode) => boolean): ReadNode | undefined {
    const last = this.lastUpTo(range.start)
    for (let at = last; at > last - CANDIDATES; at--) {
      const found = this.nodes[at]
      if (found === undefined || found.start < range.before) return undefined
      if (found.isTaken || found.end < range.end || found.end > range.behind || !isSame(found)) continue
      found.isTaken = true
      return found
    }
    return undefined
  }

  /** Whether a node of `leaf` near `range` is free and the same, although the letters do not tell that it stands there. */
  hasNear({ start, before, behind }: NodeRange, leaf: NodeRange | undefined, isSame: (read: ReadNode) => boolean): boolean {
    const at = this.lastUpTo(start)
    const end = leaf?.behind ?? Infinity
    return this.nodes.slice(Math.max(0, at - CANDIDATES), at + CANDIDATES)
      .some((read) => !read.isTaken && read.start < Math.min(end, behind) && read.end > Math.max(leaf?.before ?? 0, before) && isSame(read))
  }

  /** Whether a node of the type of `leaf` starts in front of its content at `range`. */
  startsIn(range: NodeRange, leaf: Node): boolean {
    const found = this.nodes[this.lastUpTo(range.start)]
    return found !== undefined && found.start >= range.before && found.node.type === leaf.type
  }

  /** Whether a node that is no line break starts within the letters at `range`. */
  hasConstruct({ start, end }: NodeRange): boolean {
    for (let at = this.lastUpTo(end - 1); (this.nodes[at]?.start ?? -1) >= start; at--) if (!isBreak(this.nodes[at]?.node)) return true
    return false
  }

  /** Whether a code span starts in front of `start` and ends behind `end`. */
  isInCode(start: number, end: number): boolean {
    const around = this.nodes[this.lastUpTo(start - 1)]
    return around?.node.type === 'code' && around.end >= end
  }

  /** The index of the last node that starts at or before `start`. */
  private lastUpTo(start: number): number {
    let [low, high] = [0, this.nodes.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((this.nodes[middle]?.start ?? Infinity) <= start) low = middle + 1
      else high = middle
    }
    return low - 1
  }
}

/** The characters that a parse replaces. */
const CHANGED = /[\0\p{Cs}]/u

const LINE_END = /[\n\r]/u

function withoutTrailingSpaces(value: string): string {
  let end = value.length
  while (end > 0 && (value[end - 1] === ' ' || value[end - 1] === '\t')) end--
  return value.slice(0, end)
}

/** Where the texts of a parse stand in its source. */
class ReadTexts {
  private readonly source: string
  private readonly texts: { start: number, end: number }[] = []
  /** The blanks between the letters beside a text. The texts without a letter between them share one gap. */
  private gap = { before: -1, behind: -1, first: 0, blanks: '' }

  constructor(source: string, nodes: readonly Node[]) {
    this.source = source
    const bytes = nodes.flatMap(({ type, pos }) => type === 'text' && pos !== undefined ? [pos] : [])
      .sort((a, b) => a.startOffset - b.startOffset)
    const cursor = new ByteCursor(source)
    for (const { startOffset, endOffset } of bytes) {
      this.texts.push({ start: cursor.stringOffset(startOffset), end: cursor.stringOffset(endOffset) })
    }
  }

  /**
   * Whether one text of the source holds `value` with its blanks at `range`. The spaces and tabs that end a line or, where
   * it `isLast`, the block are no loss (C2-W-022).
   */
  hold(value: string, range: NodeRange, isLast: boolean): boolean {
    if (this.holdAll(value, range)) return true
    const kept = withoutTrailingSpaces(value)
    const endsLine = isLast || this.source.length === range.end || this.source[range.end] === '\n'
    return endsLine && kept !== '' && kept !== value && this.holdAll(kept, range)
  }

  private holdAll(value: string, range: NodeRange): boolean {
    if (CHANGED.test(value)) return false
    const letters = value.trim()
    if (letters === '') return value !== '' && this.holdBlanks(value, range)
    // A cell gives a line end in a text back as a space.
    if (LINE_END.test(letters)) return false
    const blanks = value.indexOf(letters)
    // The backslash of the first letter stands between it and the blanks in front of it.
    const first = blanks > 0 && this.source[range.start - 1] === ESCAPE_MARK ? range.start - 1 : range.start
    const start = first - blanks
    const end = range.end + value.length - value.trimEnd().length
    return range.isWhole && start >= range.before && end <= range.behind && this.source.slice(start, first) + letters +
      this.source.slice(range.end, end) === value && this.holds(start, end)
  }

  /** Between the letters beside the text stand marks and no other blank. */
  private holdBlanks(value: string, { before, behind }: NodeRange): boolean {
    if (this.gap.before !== before || this.gap.behind !== behind) {
      const gap = this.source.slice(before, behind)
      this.gap = { before, behind, first: before + gap.search(/[ \t\r\n]/u), blanks: gap.replaceAll(/[^ \t\r\n]/gu, '') }
    }
    const { first, blanks } = this.gap
    return blanks === value && this.source.startsWith(value, first) && this.holds(first, first + value.length)
  }

  /** Whether a blank line stands between the letters beside `range`: none does where the writer drops the blanks that start a block. */
  hasBlankLine({ before, behind }: NodeRange): boolean {
    const feed = this.source.indexOf('\n', before)
    const next = feed < 0 ? -1 : this.source.indexOf('\n', feed + 1)
    return next >= 0 && next < behind
  }

  private holds(start: number, end: number): boolean {
    let [low, high] = [0, this.texts.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((this.texts[middle]?.start ?? Infinity) <= start) low = middle + 1
      else high = middle
    }
    return (this.texts[low - 1]?.end ?? -1) >= end
  }
}

/** Whether the letters of the next node from `nodes[at]` on, in the direction `step`, start at that side. */
function startsWithLetter(nodes: readonly Placed[], at: number, step: 1 | -1): boolean {
  for (let next = at + step; ; next += step) {
    const node = nodes[next]?.node
    if (node === undefined || isBreak(node) || node.type === 'mention' || node.type === 'tag') return true
    if (isInlineParent(node) || (node.type === 'text' && node.value === '')) continue
    return node.type === 'text' && (step === 1 ? /^[^ \t\r\n]/u : /[^ \t\r\n]$/u).test(node.value)
  }
}

type Written = ReturnType<typeof withKeptLinks>

function isLonger(value: string, start: string): boolean {
  return value.length > start.length && value.startsWith(start)
}

/** The field of `node` in which `read` holds more letters: those behind it. */
function grownField(read: Node, node: Node): 'target' | 'name' | undefined {
  if (node.type === 'mention' && read.type === 'mention') return isLonger(read.target, node.target) ? 'target' : undefined
  return node.type === 'tag' && read.type === 'tag' && isLonger(read.name, node.name) ? 'name' : undefined
}

/** Whether no source gives `node` back: a value without a letter, or a line break that ends its block. */
function writesNothing(node: Node, isLast: boolean): boolean {
  if (node.type === 'soft_break') return isLast
  return (node.type === 'code' || node.type === 'math' || node.type === 'raw_inline') && node.value === ''
}

/** Whether `node` holds texts without a letter alone, which only the source of an empty node can stand for. */
function holdsEmptyText(node: Node): boolean {
  return isInlineParent(node) && node.children.length > 0 && node.children.every((child) => child.type === 'text' && child.value === '')
}

/** Lines that hold nothing, or one CR that the line ending takes. */
const EMPTY_LINES = /^(?:[ \t]*(?:\r[ \t]*)?\n)*[ \t]*(?:\r[ \t]*)?$/u

/** The index of the first of the `nodes` of the heading `leaf` with content. The soft breaks in front of it are not written. */
function contentStart({ node: leaf, nodes }: SplitLeaf): number {
  if (leaf.type !== 'heading') return 0
  return nodes.findIndex(({ node }) => node.type === 'text' ? !EMPTY_LINES.test(node.value)
    : node.type !== 'soft_break' && !isUnmarked(node) && !omittedPair(node) && !(node.type === 'inline_extension' && writesFallback(node)))
}

/** The reports that the leaves get, by the path of the node, and the paths of those that they lose. */
class SplitReports {
  /** Where the leaf that is settled stands, if all of it is found. */
  private leafRange: NodeRange | undefined
  readonly dropped = new Set<string>()
  readonly added = new Map<string, string | null>()
  private readonly reported: ReadonlySet<string>
  private readonly ranges: NodeRanges
  private readonly reads: ReadNodes
  private readonly leaves: ReadNodes
  private readonly texts: ReadTexts
  private readonly destinations: ReadonlyMap<string, string>
  private readonly leftOut: ReadonlySet<string> | undefined

  constructor(reported: ReadonlySet<string>, leftOut: ReadonlySet<string> | undefined, ranges: NodeRanges, reads: ReadNodes,
    leaves: ReadNodes, texts: ReadTexts, destinations: ReadonlyMap<string, string>) {
    this.texts = texts
    this.leaves = leaves
    this.destinations = destinations
    this.leftOut = leftOut
    this.reported = reported
    this.ranges = ranges
    this.reads = reads
  }

  private add(path: string, field: string | null = null): void {
    if (!this.reported.has(path) && (field === null || !this.reported.has(`${path}/${field}`))) this.added.set(path, field)
  }

  /**
   * Reports the texts over a blank line in `leaf` and the nodes that the source lacks behind the first one. The inner nodes
   * go first: of two equal ones, a letter in front takes the outer one.
   */
  settle(leaf: SplitLeaf): void {
    // An empty text writes nothing behind the last node.
    const last = leaf.nodes.reduce((found, { node }, at) => node.type === 'text' && node.value === '' ? found : at, -1)
    const isLast = (placed: Placed, at: number): boolean => placed.above?.node === leaf.node && at === last
    const hasLineComment = leaf.nodes.some(({ node }) => node.type === 'comment' && node.form === 'line')
    const start = contentStart(leaf)
    const splitters = this.unnamedSplitters(leaf)
    this.leafRange = this.wholeRange(leaf.node)
    let next: Node | undefined
    for (let at = leaf.nodes.length - 1; at >= 0; at--) {
      const placed = leaf.nodes[at]
      if (placed === undefined || (at < start && placed.node.type === 'soft_break')) continue
      const { node, path } = placed
      if (node.type === 'text') this.settleText(node, leaf, at, isLast(placed, at))
      else if (leaf.around.has(placed) || splitters.has(placed) || writesNothing(node, isLast(placed, at))) this.add(path)
      else if (isBreak(node)) this.settleBreak(placed, isLast(placed, at))
      else if (!leaf.beside.has(placed) && placed.isSplitter !== true) this.settleOwn(placed, next, hasLineComment)
      // Small caps and nodes that write nothing keep no two spans apart.
      if (!isUnmarked(node) && !holdsNothing(node)) next = node
    }
    if (this.isStanding(leaf.node)) this.dropped.add(leaf.path)
  }

  /** Whether a block around the one at `path` is reported. */
  private isCovered(path: string): boolean {
    let end = path.lastIndexOf('/')
    while (end > 0 && !this.reported.has(path.slice(0, end))) end = path.lastIndexOf('/', end - 1)
    return end > 0 || this.reported.has('')
  }

  /** The nodes of `leaf` over a blank line whose loss no report names: one of their fields can have it, or a node around them. */
  private unnamedSplitters({ node: leaf, nodes }: SplitLeaf): ReadonlySet<Placed> {
    const inLost = new Set<Placed>()
    const found = new Set<Placed>()
    for (const placed of nodes) {
      const { node, path, above, isSplitter } = placed
      if (above !== undefined && above.node !== leaf && (inLost.has(above) || this.reported.has(above.path))) inLost.add(placed)
      else if (isSplitter === true && !this.hasField(node, path)) found.add(placed)
    }
    return found
  }

  /** Settles a node that is no text and no break, with the node that writes something behind it. */
  private settleOwn(placed: Placed, next: Node | undefined, hasLineComment: boolean): void {
    const { node, path } = placed
    if (node.type === 'code') this.settleCode(node, path, next)
    else if (node.type === 'citation_group') this.settleCitations(node, path)
    else if (node.type === 'comment') this.settleComment(node, path, hasLineComment)
    else if (!NAMED_ELSEWHERE.has(node.type)) this.settleNode(placed)
  }

  settleAll(leaves: readonly SplitLeaf[]): void {
    for (const leaf of leaves) this.settle(leaf)
    for (const leaf of leaves) this.settleCovered(leaf)
  }

  /**
   * Names the math, the raw inlines and what a code span takes in behind a split node of `leaf`, where the report of a block
   * around the leaf stood for them. That report goes.
   */
  private settleCovered(leaf: SplitLeaf): void {
    if (!this.isCovered(leaf.path)) return
    this.leafRange = this.wholeRange(leaf.node)
    for (const placed of leaf.nodes) {
      if (placed.isSplitter === true || leaf.texts.has(placed)) continue
      if (placed.node.type === 'math' || placed.node.type === 'raw_inline') this.settleNode(placed)
      else this.settleInCode(placed)
    }
  }

  private settleInCode({ node, path }: Placed): void {
    if (node.type === 'code' || childNodes(node).length > 0 || holdsNothing(node)) return
    if (this.reported.has(path) || this.hasField(node, path)) return
    const range = this.ranges.of(node)
    if (range === undefined) return
    // A node without letters takes the place between its neighbors.
    const [start, end] = range.start < range.end ? [range.start, range.end] : [range.before + 1, range.behind]
    if (this.reads.isInCode(start, end)) this.add(path, node.type === 'text' ? 'value' : null)
  }

  /** Takes back the reports of the texts in `leaf`, which no text splits, that the source holds as they are. */
  settleTexts(leaf: SplitLeaf): void {
    leaf.nodes.forEach(({ node, above }, at) => {
      if (node.type === 'text') this.settleText(node, leaf, at, above?.node === leaf.node && at === leaf.nodes.length - 1)
    })
  }

  /** Whether the source still holds the start of `leaf`, as a heading. */
  private isStanding(leaf: Node): boolean {
    if (leaf.type === 'paragraph') return true
    const range = this.ranges.of(leaf)
    return range !== undefined && this.leaves.startsIn(range, leaf)
  }

  /** Names the `field` of the node at `path`, which is no longer lost as a whole. */
  private nameField(path: string, field: string): void {
    this.dropped.add(path)
    if (!this.reported.has(`${path}/${field}`)) this.added.set(path, field)
  }

  /** Whether the source holds a node of the type of `node`, which has no letters, between those beside it. */
  private isKept(node: Node, range: NodeRange): boolean {
    return this.reads.take(range, (read) => read.node.type === node.type) !== undefined
  }

  /** The text beside a break that makes a blank line stands for its loss, and one that the source holds is none. */
  private settleBreak({ node, path, inLine, isBroken, isSecond }: Placed, isLast: boolean): void {
    if (isSecond === true || !this.reported.has(path)) return
    // A hard break with content behind it can keep its backslash and still end its line in a line block, which is its loss.
    if (inLine === true && !isLast) return
    const range = this.ranges.of(node)
    if (range === undefined) return
    if ((isBroken === true && this.texts.hasBlankLine(range)) || this.isKept(node, range)) this.dropped.add(path)
  }

  /** Names the value of a text over a blank line, and takes back the reports of another one that the source holds as it is. */
  private settleText(node: TextNode, { nodes, texts }: SplitLeaf, at: number, isLast: boolean): void {
    const placed = nodes[at]
    if (placed === undefined) return
    const { path } = placed
    if (texts.has(placed)) {
      // C2-W-124: a line feed in a mark of a line block is the loss of the mark.
      if (placed.inLine === true && placed.inMark === true && !isBlankText(node)) return
      // An empty text has no value to lose: the second break beside it is the loss.
      if (node.value !== '') this.nameField(path, 'value')
      return
    }
    const range = this.ranges.of(node)
    if (range === undefined) return
    if (!this.texts.hold(node.value, range, isLast)) {
      // A text that reads back as a construct has lost its value.
      if (range.isWhole && this.reads.hasConstruct(range)) this.add(path, 'value')
      return
    }
    // A blank beside a mark can be one of the node with that mark.
    if (node.value.trim() === '' && !(startsWithLetter(nodes, at, 1) && startsWithLetter(nodes, at, -1))) return
    this.dropped.add(path)
    this.dropped.add(`${path}/value`)
  }

  private settleNode({ node, path }: Placed): void {
    if (this.leftOut?.has(path) === true) {
      this.add(path)
      return
    }
    const range = this.ranges.of(node)
    if (range === undefined) return
    const key = keyOf(node, this.destinations)
    const isCopy = hasInlineSource(node)
    const isSame = (read: ReadNode): boolean =>
      read.node.type === node.type && (read.key ??= keyOf(read.node, this.destinations)) === key &&
      (isCopy ? read.start === range.start : !holdsEmptyText(node) || childNodes(read.node).length > 0)
    if (this.reads.take(range, isSame) !== undefined) this.dropped.add(path)
    else if (range.isWhole || (range.hasContent && this.hasField(node, path))) {
      const isNear = (read: ReadNode): boolean => isSame(read) && altOf(read.node) === altOf(node) &&
        (treeListKey(childNodes(read.node)) === treeListKey(childNodes(node)) || this.isNamedIn(path))
      if (this.reported.has(path) || !this.reads.hasNear(range, this.leafRange, isNear)) this.addLost(node, path, range)
    }
  }

  private wholeRange(node: Node): NodeRange | undefined {
    const range = this.ranges.of(node)
    return range?.isWhole === true ? range : undefined
  }

  /** Whether a node in the one at `path` has a report. */
  private isNamedIn(path: string): boolean {
    return [...this.reported, ...this.added.keys()].some((place) => place.startsWith(`${path}/`))
  }

  private addLost(node: Node, path: string, range: NodeRange): void {
    const around = { ...range, behind: Infinity }
    const grown = this.reads.take(around, (read) => grownField(read.node, node) !== undefined)
    const field = grown && grownField(grown.node, node)
    if (field !== undefined) this.nameField(path, field)
    else if (!this.hasField(node, path) || this.reads.take(around, (read) => read.node.type === node.type) === undefined) this.add(path)
  }

  /** Whether the loss of a field of `node` is reported. */
  private hasField(node: Node, path: string): boolean {
    return Object.keys(node).some((name) => this.reported.has(`${path}/${name}`))
  }

  /** The report of a citation group stands for the citations in it. */
  private settleCitations({ children }: CitationGroupNode, path: string): void {
    if (this.reported.has(path)) children.forEach((_, at) => { this.dropped.add(`${path}/children/${at}`) })
  }

  /**
   * Takes back the report of a comment that the source holds. A line comment can take in the one behind it, and no letter
   * tells which one of the comments without a value is left then.
   */
  private settleComment(node: CommentNode, path: string, hasLineComment: boolean): void {
    if (node.value === '' && hasLineComment) return
    const range = this.ranges.of(node)
    const isSame = ({ node: read }: ReadNode): boolean => read.type === 'comment' && read.form === node.form && read.value === node.value
    if (range === undefined || this.reads.take(range, isSame) === undefined) return
    this.dropped.add(path)
    this.dropped.add(`${path}/value`)
  }

  /** C2-W-112: the report of joined spans names those behind the first one. A raw span that joins it has no such report. */
  private settleCode(node: CodeNode, path: string, next: Node | undefined): void {
    const range = this.ranges.of(node)
    const isFirst = ({ node: read }: ReadNode): boolean =>
      read.type === 'code' && (next?.type === 'raw_inline' ? read.value === node.value : read.value.startsWith(node.value))
    if (range === undefined) return
    if (this.reads.take({ ...range, behind: Infinity }, isFirst) !== undefined) this.dropped.add(path)
    else if (range.isWhole && !this.hasField(node, path) && !this.reads.hasNear(range, this.leafRange, isFirst)) this.add(path)
  }
}

/** The blocks in `node`, which a comment is none of. */
function blocksIn(node: Node): Node[] {
  return childNodes(node).filter(({ type }) => type !== 'comment')
}

/** The title of `node` to compare it. The source of an extension reads back as another node. */
function titleKey(node: Node): string {
  const title: readonly Node[] = 'title' in node && Array.isArray(node.title) ? node.title : []
  return treeListKey(title.filter(({ type }) => type !== 'inline_extension'))
}

/** Tells the containers that the source holds, but for the leaves in them that a text splits. */
class SplitContainers {
  private readonly ranges: NodeRanges
  private readonly reads: ReadNodes
  private readonly read: DocumentNode
  private readonly split: ReadonlySet<Node>
  private readonly cursor: ByteCursor

  constructor(ranges: NodeRanges, source: string, read: DocumentNode, below: readonly Placed[], leaves: readonly SplitLeaf[]) {
    this.ranges = ranges
    this.read = read
    this.reads = new ReadNodes(source, below.flatMap(({ node }) => isBlockParent(node) ? [node] : []))
    this.split = new Set(leaves.map(({ node }) => node))
    this.cursor = new ByteCursor(source)
  }

  private readOf(container: Node): Node | undefined {
    if (container.type === 'document') return this.read
    const range = this.ranges.of(container)
    return range && this.reads.take(range, ({ node }) => node.type === container.type)?.node
  }

  /** Whether each block of `container` stands in the source, a split one as several, and no other block beside them. */
  isKept(container: Node, isTitleNamed: boolean): boolean {
    const read = this.readOf(container)
    if (read === undefined || (!isTitleNamed && titleKey(read) !== titleKey(container))) return false
    const found = blocksIn(read)
    let next = 0
    for (const block of blocksIn(container)) {
      const behind = this.ranges.of(block)?.behind
      if (behind === undefined || found[next]?.type !== block.type) return false
      const first = next
      while (this.endOf(found[next]) <= behind) next++
      if (next === first || (next > first + 1 && !this.split.has(block))) return false
    }
    return next === found.length
  }

  private endOf(node: Node | undefined): number {
    return node?.pos === undefined ? Infinity : this.cursor.stringOffset(node.pos.endOffset)
  }
}

/** The reported containers around `leaves`. */
function reportedAround(leaves: readonly SplitLeaf[], reported: ReadonlySet<string>): Set<string> {
  const around = new Set<string>()
  const known = new Set<string>()
  for (const { path } of leaves) {
    for (let at = path; at !== '' && !known.has(at);) {
      known.add(at)
      at = at.slice(0, at.lastIndexOf('/'))
      if (reported.has(at)) around.add(at)
    }
  }
  return around
}

/**
 * The write of `withKeptLinks`. The reports of a leaf that a text over a blank line splits stand at the nodes that are lost, and
 * each mention, tag and soft break without a source and each node of a heading that loses a line end has one.
 */
export function withLossReports(...args: Parameters<typeof withKeptLinks>): Written {
  const [document, options, , write] = args
  const split = withSplitTextReports(document, withJoinedReports(document, options, withKeptLinks(...args), write))
  const output = { ...split.output, diagnostics: withoutRepeats(split.output.diagnostics) }
  const written = { ...split, output }
  let { stats } = written
  const rewrite = (copy: DocumentNode): Written => {
    const other = withKeptLinks(copy, options, write(copy, options), write)
    stats = combineStats([other.stats, stats])
    return other
  }
  const authored = new Set(options?.layout?.nodes.flatMap(({ path, rawRef }) => rawRef === undefined ? [] : [path]))
  const names = unreportedNames(document, written, rewrite, authored)
  const added: Losses = new Map<string, readonly string[] | string | null>([...names, ...unreportedParts(document, output.diagnostics),
    ...unreportedComments(document, written),
    ...unreportedLineEnds(document, output.diagnostics)])
  const all = added.size === 0 ? output.diagnostics : withLosses(document, output.diagnostics, added)
  const empty = unreportedEmptyTexts(document, all)
  const named = withLosses(document, all.filter(({ path }) => path === undefined || !empty.dropped.has(path)), empty.added)
  const diagnostics = withoutStandingBlocks(document, withoutFieldsOfLostBreaks(document, named),
    () => written.read ?? buildSource(output.source, true).document)
  return { ...written, stats, output: { ...output, diagnostics } }
}

/** Two steps of the write can name the same loss. */
function withoutRepeats(diagnostics: Diagnostic[]): Diagnostic[] {
  const named = new Set<string>()
  return diagnostics.filter(({ code, path }) => {
    if (path === undefined) return true
    const key = `${code} ${path}`
    return !named.has(key) && named.add(key)
  })
}

function withSplitTextReports(document: DocumentNode, written: Written): Written {
  const { output, read } = written
  if (output.diagnostics.length === 0 || !(holdsBlankText(document) || reportsComment(document, output.diagnostics))) return written
  const all = placedBelow(document, { node: document, path: '' })
  const back = read ?? buildSource(output.source, true).document
  const readBelow = placedBelow(back, { node: back, path: '' })
  const leaves = splitLeaves(all, readBelow)
  const reported = new Set(output.diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
  const others = reportedLeaves(all, leaves, reported)
  if (leaves.length === 0 && others.length === 0) return written
  const lost = new Set(all.flatMap(({ node, path }) => reported.has(path) ? [node] : []))
  const { leftOut } = written.stats
  const ranges = new NodeRanges(document, output.source, formKindOf(leftOutOf(document, leftOut), (node) => lost.has(node)))
  const blocks = readBelow.flatMap(({ node }) => INLINE_TYPES.has(node.type) ? [] : [node])
  const inline = readBelow.flatMap(({ node }) => INLINE_TYPES.has(node.type) ? [node] : [])
  const destinations = destinationsIn(back)
  const readsOf = (nodes: readonly Node[]): ReadNodes => new ReadNodes(output.source, nodes)
  const [reads, blockReads, texts] = [readsOf(inline), readsOf(blocks), new ReadTexts(output.source, inline)]
  const newReports = (): SplitReports => new SplitReports(reported, leftOut, ranges, reads, blockReads, texts, destinations)
  const reports = newReports()
  reports.settleAll(leaves)
  for (const leaf of heldLeaves(others, newReports)) reports.settleTexts(leaf)
  const around = reportedAround(leaves, reported)
  const containers = around.size === 0 ? undefined : new SplitContainers(ranges, output.source, back, readBelow, leaves)
  for (const path of around) {
    const container = path === '' ? document : nodeAt(document, path)
    if (container !== null && containers?.isKept(container, reported.has(`${path}/title`)) === true) reports.dropped.add(path)
  }
  const kept = output.diagnostics.filter(({ code, path }) => path === undefined || !reports.dropped.has(path) ||
    (code !== STRUCTURE && !path.endsWith('/value')))
  return { ...written, output: { ...output, diagnostics: withLosses(document, kept, reports.added) } }
}

/** The `leaves` whose nodes without a report are all in the source. Each leaf is settled alone to tell, by `newReports`. */
function heldLeaves(leaves: readonly ReportedLeaf[], newReports: () => SplitReports): ReportedLeaf[] {
  return leaves.filter((leaf) => {
    if (leaf.isNamed) return true
    const reports = newReports()
    reports.settle(leaf)
    return reports.added.size === 0
  })
}

/** Whether a report names a text that spells a comment. The write named it before the comment took its backslash. */
function reportsComment(document: DocumentNode, diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(({ path }) => {
    const node = path?.endsWith('/value') === true ? nodeAt(document, path.slice(0, -'/value'.length)) : null
    return node?.type === 'text' && holdsCommentOpener(node.value)
  })
}

/** Whether a text or another node of `root` ends its block or its line. */
function holdsBlankText(root: DocumentNode): boolean {
  const pending: [node: Node, inLine: boolean][] = [[root, false]]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const node = next[0]
    const inLine = next[1] || node.type === 'line'
    if (isBlankText(node) || (inLine && endsLine(node)) || isSplitter(node, false, false)) return true
    const isMark = INLINE_TYPES.has(node.type)
    let isBroken = false
    forEachSlot(node, (nodes) => {
      isBroken ||= brokenTexts(node, nodes).size > 0 || nodes.some((child, at) => child.type === 'text' ? isBrokenAt(nodes, at)
        : isMark && child.type === 'soft_break' && followsBreak(nodes, at))
      for (const child of nodes) pending.push([child, inLine])
    }, undefined, root.extensions)
    if (isBroken) return true
  }
  return false
}

type Losses = ReadonlyMap<string, readonly string[] | string | null>

function withLosses(document: DocumentNode, kept: Diagnostic[], added: Losses): Diagnostic[] {
  if (added.size === 0) return kept
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const place = placeOf(frame, ordinal)
    const parts = added.get(place.pointer)
    if (parts === undefined) return
    for (const field of typeof parts === 'string' || parts === null ? [parts] : parts) {
      const entry = lossOf(frame.node, field)
      placeAt(entry, frame.node, place, field === null ? '' : `/${field}`)
      losses.push(entry)
    }
  })
  return inDocumentOrder(document, [...kept, ...losses])
}
