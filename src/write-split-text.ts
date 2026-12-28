// C2-W-117, C2-W-124: a text over a blank line ends its block in the source. The text loses its value then. The block
// around it is no loss, and no node behind the text that the source still holds.
import { buildSource } from './ast-blocks.ts'
import { pushAll } from './arrays.ts'
import { foldLabel } from './ast-attributes.ts'
import {
  childNodes, type CitationGroupNode, type CodeNode, type DocumentNode, forEachSlot, isBlockParent, isInlineParent, type Node, nodeAt,
  type TextNode,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { type NodeRange, NodeRanges } from './write-copied-ranges.ts'
import { formKindOf, leftOutOf } from './write-live-copied.ts'
import { attributeKeys, INLINE_TYPES } from './write-live-constructs.ts'
import { hasInlineSource } from './write-source-places.ts'
import { withKeptLinks } from './write-lost-links.ts'
import { lossOf } from './write-state.ts'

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
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step)) return
      const above = step === 'children' ? next : undefined
      children.forEach((child, at) => {
        below.push({ node: child, path: single ? `${path}/${step}` : `${path}/${step}/${at}`, above, inCell })
      })
    }, undefined, document.extensions)
    pushAll(pending, below.reverse())
  }
  return found
}

function isBlankText(node: Node): node is TextNode {
  return node.type === 'text' && BLANK_LINE.test(node.value)
}

/** A leaf block with a text over a blank line. */
interface SplitLeaf extends Placed {
  nodes: Placed[]
  /** The texts over a blank line. */
  texts: ReadonlySet<Placed>
  /** The nodes around those texts. */
  around: ReadonlySet<Placed>
}

/** The leaves of the tree `all` that a text splits. The source reads as `read`: only a data cell spells a blank line in a text. */
function splitLeaves(all: readonly Placed[], read: readonly Placed[]): SplitLeaf[] {
  const spelled = new Set(read.flatMap(({ node }) => isBlankText(node) ? [node.value] : []))
  const texts = new Set(all.filter(({ node, inCell }) => isBlankText(node) && !(inCell === true && spelled.has(node.value))))
  const around = new Set<Placed>()
  for (const { above } of texts) {
    for (let at = above; at !== undefined && isInlineParent(at.node) && !around.has(at); at = at.above) {
      around.add(at)
      if (!INLINE_TYPES.has(at.node.type)) break
    }
  }
  return all.flatMap((placed, at) => {
    if (INLINE_TYPES.has(placed.node.type) || !around.has(placed)) return []
    let end = at + 1
    while (all[end]?.path.startsWith(`${placed.path}/`) === true) end++
    return [{ ...placed, nodes: all.slice(at + 1, end), texts, around }]
  })
}

interface ReadNode {
  node: Node
  key: string
  start: number
  end: number
  isTaken: boolean
}

/** How many nodes of the source are compared with one of the tree, so that the cost stays linear. */
const CANDIDATES = 64

/** Nodes of the parse of a source, in its order. */
class ReadNodes {
  private readonly nodes: ReadNode[] = []

  constructor(source: string, nodes: readonly Node[], destinations: ReadonlyMap<string, string>) {
    const cursor = new ByteCursor(source)
    for (const node of nodes) {
      if (node.type === 'text' || node.pos === undefined) continue
      const start = cursor.stringOffset(node.pos.startOffset)
      this.nodes.push({ node, key: keyOf(node, destinations), start, end: node.pos.endOffset, isTaken: false })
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

  /** Whether a node of the type of `leaf` starts in front of its content at `range`. */
  startsIn(range: NodeRange, leaf: Node): boolean {
    const found = this.nodes[this.lastUpTo(range.start)]
    return found !== undefined && found.start >= range.before && found.node.type === leaf.type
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

/** The reports that the leaves get, by the path of the node, and the paths of those that they lose. */
class SplitReports {
  readonly dropped = new Set<string>()
  readonly added = new Map<string, string | null>()
  private readonly reported: ReadonlySet<string>
  private readonly ranges: NodeRanges
  private readonly reads: ReadNodes
  private readonly leaves: ReadNodes
  private readonly destinations: ReadonlyMap<string, string>
  private readonly leftOut: ReadonlySet<string> | undefined

  constructor(reported: ReadonlySet<string>, leftOut: ReadonlySet<string> | undefined, ranges: NodeRanges, reads: ReadNodes,
    leaves: ReadNodes, destinations: ReadonlyMap<string, string>) {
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
    for (let at = leaf.nodes.length - 1; at >= 0; at--) {
      const placed = leaf.nodes[at]
      if (placed === undefined) continue
      const { node, path } = placed
      if (leaf.texts.has(placed)) this.add(path, 'value')
      else if (leaf.around.has(placed) ||
        writesNothing(node, placed.above?.node === leaf.node && at === last)) this.add(path)
      else if (node.type === 'code') this.settleCode(node, path)
      else if (node.type === 'citation_group') this.settleCitations(node, path)
      else if (!NAMED_ELSEWHERE.has(node.type)) this.settleNode(placed)
    }
    if (this.isStanding(leaf.node)) this.dropped.add(leaf.path)
  }

  /** Whether the source still holds the start of `leaf`, as a heading. */
  private isStanding(leaf: Node): boolean {
    if (leaf.type === 'paragraph') return true
    const range = this.ranges.of(leaf)
    return range !== undefined && this.leaves.startsIn(range, leaf)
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
      read.key === key && (isCopy ? read.start === range.start : !holdsEmptyText(node) || childNodes(read.node).length > 0)
    if (this.reads.take(range, isSame) !== undefined) this.dropped.add(path)
    else if (range.isWhole || (range.hasContent && this.hasField(node, path))) this.addLost(node, path, range)
  }

  private addLost(node: Node, path: string, range: NodeRange): void {
    const around = { ...range, behind: Infinity }
    const grown = this.reads.take(around, (read) => grownField(read.node, node) !== undefined)
    if (grown !== undefined) this.add(path, grownField(grown.node, node))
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

  /** C2-W-112: the report of joined spans names those behind the first one. */
  private settleCode(node: CodeNode, path: string): void {
    const range = this.ranges.of(node)
    const isFirst = (read: ReadNode): boolean => read.node.type === 'code' && read.node.value.startsWith(node.value)
    if (range !== undefined && this.reads.take({ ...range, behind: Infinity }, isFirst) !== undefined) this.dropped.add(path)
  }
}

/** The blocks in `node`, which a comment is none of. */
function blocksIn(node: Node): Node[] {
  return childNodes(node).filter(({ type }) => type !== 'comment')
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
    this.reads = new ReadNodes(source, below.flatMap(({ node }) => isBlockParent(node) ? [node] : []), new Map())
    this.split = new Set(leaves.map(({ node }) => node))
    this.cursor = new ByteCursor(source)
  }

  /** Whether each block of `container` stands in the source, a split one as several, and no other block beside them. */
  isKept(container: Node): boolean {
    const range = this.ranges.of(container)
    const read = container.type === 'document' ? this.read
      : range && this.reads.take(range, ({ node }) => node.type === container.type)?.node
    if (read === undefined) return false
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

/** The write of `withKeptLinks`. The reports of a leaf that a text over a blank line splits stand at the nodes that are lost. */
export function withLossReports(...args: Parameters<typeof withKeptLinks>): Written {
  return withSplitTextReports(args[0], withKeptLinks(...args))
}

function withSplitTextReports(document: DocumentNode, written: Written): Written {
  const { output, read } = written
  if (output.diagnostics.length === 0 || !holdsBlankText(document)) return written
  const all = placedBelow(document, { node: document, path: '' })
  const back = read ?? buildSource(output.source, true).document
  const readBelow = placedBelow(back, { node: back, path: '' })
  const leaves = splitLeaves(all, readBelow)
  if (leaves.length === 0) return written
  const reported = new Set(output.diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
  const lost = new Set(all.flatMap(({ node, path }) => reported.has(path) ? [node] : []))
  const { leftOut } = written.stats
  const ranges = new NodeRanges(document, output.source, formKindOf(leftOutOf(document, leftOut), (node) => lost.has(node)))
  const blocks = readBelow.flatMap(({ node }) => INLINE_TYPES.has(node.type) ? [] : [node])
  const inline = readBelow.flatMap(({ node }) => INLINE_TYPES.has(node.type) ? [node] : [])
  const destinations = destinationsIn(back)
  const readsOf = (nodes: readonly Node[]): ReadNodes => new ReadNodes(output.source, nodes, destinations)
  const reports = new SplitReports(reported, leftOut, ranges, readsOf(inline), readsOf(blocks), destinations)
  for (const leaf of leaves) reports.settle(leaf)
  const around = reportedAround(leaves, reported)
  const containers = around.size === 0 ? undefined : new SplitContainers(ranges, output.source, back, readBelow, leaves)
  for (const path of around) {
    const container = path === '' ? document : nodeAt(document, path)
    if (container !== null && containers?.isKept(container) === true) reports.dropped.add(path)
  }
  const kept = output.diagnostics.filter(({ code, path }) => code !== STRUCTURE || path === undefined || !reports.dropped.has(path))
  return { ...written, output: { ...output, diagnostics: withLosses(document, kept, reports.added) } }
}

/** Whether a text of `root` holds a blank line. */
function holdsBlankText(root: DocumentNode): boolean {
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBlankText(node)) return true
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) }, undefined, root.extensions)
  }
  return false
}

function withLosses(document: DocumentNode, kept: Diagnostic[], added: ReadonlyMap<string, string | null>): Diagnostic[] {
  if (added.size === 0) return kept
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const place = placeOf(frame, ordinal)
    const field = added.get(place.pointer)
    if (field === undefined) return
    const entry = lossOf(frame.node, field)
    placeAt(entry, frame.node, place, field === null ? '' : `/${field}`)
    losses.push(entry)
  })
  return inDocumentOrder(document, [...kept, ...losses])
}
