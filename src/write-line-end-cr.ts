// C2-W-016: a CR at the end of a written line is read as part of the line ending, so no spelling keeps it.
import { pushAll, pushReversed } from './arrays.ts'
import {
  captionOf, childNodes, type CommentNode, type HeadingNode, isInlineParent, type Node, type ParagraphNode, type TextNode,
} from './ast.ts'
import { edgeBreaks, hasAttributeLine, losesAttributeLine } from './write-blank-content.ts'
import { isLostWhole, lose, type RepairWriter, type Writer } from './write-state.ts'
import { LINE_COMMENT } from './write-tables.ts'
import { countCrEnds } from './write-trim.ts'

// C2-N-081, C2-X-023: these write their source instead of their children.
export function writesSource(node: Node): boolean {
  return node.type === 'include' || node.type === 'block_extension' || (node.type === 'inline_extension' && node.source !== undefined)
}

function blanksBefore(value: string, from: number): number {
  let at = from
  while (value[at - 1] === ' ' || value[at - 1] === '\t') at--
  return at
}

/** Where the last CR of `value` and the blanks around it start, or -1 where more than blanks follows it. */
function lineEndCr(value: string): number {
  const end = blanksBefore(value, value.length)
  return value[end - 1] === '\r' ? blanksBefore(value, end - 1) : -1
}

/** The text or line comment `children[at]` where its line ends in a CR. The last child ends a line only where its `leaf` does. */
function crAtEnd(children: readonly Node[], at: number, leaf: boolean): TextNode | CommentNode | null {
  const child = children[at]
  const next = children[at + 1]
  if (!child || (next === undefined ? !leaf : next.type !== 'soft_break')) return null
  return (child.type === 'text' || (child.type === 'comment' && child.form === 'line')) && lineEndCr(child.value) >= 0 ? child : null
}

/** The texts and comments below `roots` that lose a CR. A `lost` structure has its one report (C2-A-175). */
export function lineEndCrs(roots: readonly Node[], lost: ReadonlySet<Node>): Node[] {
  const found: Node[] = []
  const pending: [Node, boolean][] = roots.map((root): [Node, boolean] => [root, false]).reverse()
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, inline] = entry
    if (lost.has(node)) continue
    const caption = captionOf(node)
    if (caption) pending.push([caption, false])
    if (writesSource(node)) continue
    const leaf = node.type === 'paragraph' || node.type === 'heading'
    const children = childNodes(node)
    if (leaf || inline) children.forEach((_, at) => { const end = crAtEnd(children, at, leaf); if (end) found.push(end) })
    pushReversed(pending, children.map((child): [Node, boolean] => [child, leaf || inline]))
  }
  return found
}

function withValue(node: TextNode | CommentNode): Node[] {
  const value = node.value.slice(0, lineEndCr(node.value))
  return node.type === 'text' && value === '' ? [] : [{ ...node, value }]
}

/** The inline `children` below a leaf as their lines read back, where the leaf itself ends no line in them. */
function readInline(children: readonly Node[], leaf: boolean): readonly Node[] {
  let changed = false
  const read = children.flatMap((child, at): Node[] => {
    const end = crAtEnd(children, at, leaf)
    const nested = writesSource(child) ? [] : childNodes(child)
    const kept = end ? nested : readInline(nested, false)
    if (!end && kept === nested) return [child]
    changed = true
    return end ? withValue(end) : [{ ...child, children: kept } as Node]
  })
  return changed ? read : children
}

/** The lines of `children`, each behind the soft break that starts it. */
function splitLines(children: readonly Node[]): Node[][] {
  const lines: Node[][] = []
  let from = 0
  children.forEach((child, at) => {
    if (child.type !== 'soft_break') return
    lines.push(children.slice(from, at))
    from = at
  })
  return [...lines, children.slice(from)]
}

/** The inline `children` of a leaf as the blocks of lines they read back as: a line of one CR is blank, so it ends its block. */
function readLeaf(children: readonly Node[]): Node[][] {
  const blocks: Node[][] = []
  let block: Node[] | null = null
  for (const line of splitLines(children)) {
    const start = line.slice(0, line[0]?.type === 'soft_break' ? 1 : 0)
    const text = line.slice(start.length)
    const read = readInline(text, true)
    const blank = text.length > 0 && read.length === 0
    if (!blank) {
      if (block) pushAll(block, start)
      block ??= []
      pushAll(block, read)
      continue
    }
    // An empty line that the tree supplied holds no CR, so its break stays a loss.
    if (block) blocks.push(block.length === 0 ? start : block)
    block = null
  }
  return block ? [...blocks, block] : blocks
}

/** The blocks `leaf` reads back as. */
function readLeafBlocks(leaf: ParagraphNode | HeadingNode): Node[] {
  const [first = [], ...rest] = readLeaf(leaf.children)
  const same = rest.length === 0 && first.length === leaf.children.length && first.every((child, at) => child === leaf.children[at])
  if (same) return [leaf]
  const below = rest.map((children) => ({ type: 'paragraph', children }) as Node)
  const blank = leaf.type === 'paragraph' && first.length === 0 && leaf.attrs === undefined
  return blank ? below : [{ ...leaf, children: first } as Node, ...below]
}

/** The blocks `node` reads back as, before its caption. */
function readHost(node: Node): Node[] {
  if (writesSource(node)) return [node]
  if (node.type === 'paragraph' || node.type === 'heading') return readLeafBlocks(node)
  const children = childNodes(node)
  const kept = readBlocks(children)
  return kept === children ? [node] : [{ ...node, children: kept } as Node]
}

/** `nodes` as they read back where no CR at a line end counts: a paragraph of blank lines is no block. */
function readBlocks(nodes: readonly Node[]): readonly Node[] {
  let changed = false
  const read = nodes.flatMap((node): Node[] => {
    const blocks = readHost(node)
    const caption = captionOf(node)
    const captioned = caption && readBlocks([caption])[0]
    if (blocks[0] === node && captioned === caption) return blocks
    changed = true
    return captioned === caption ? blocks : blocks.map((block, at) => at === 0 ? { ...block, caption: captioned } as Node : block)
  })
  return changed ? read : nodes
}

/** The blocks of the written `group` as they read back once `loseLineEnds` reports the CR of each line end. */
export function withoutLineEndCrs(w: Pick<Writer, 'lines'>, group: readonly Node[], crEnds = hasLineEndCrs(w)): readonly Node[] {
  return crEnds ? readBlocks(group) : group
}

export function hasLineEndCrs(w: Pick<Writer, 'lines'>): boolean {
  return countCrEnds(w.lines) > 0
}

/**
 * C2-W-117: reports what the line ends of the written `group` take, whose losses start at `from`: each CR, and beside any loss the
 * attribute lines in front of an empty line and the breaks at the edges of a paragraph.
 */
export function loseLineEnds(w: RepairWriter & Pick<Writer, 'lines'>, group: readonly Node[], from: number): void {
  loseLineEndCrs(w, group, from)
  if (w.losses.entries.length > from) loseEdges(w, group)
}

/** Reports each CR at a line end of `group`, whatever its block reads as. */
function loseLineEndCrs(w: RepairWriter & Pick<Writer, 'lines'>, group: readonly Node[], from: number): void {
  if (countCrEnds(w.lines) === 0) return
  const structures = w.losses.nodes.slice(from).filter((_, at) => w.losses.entries[from + at]?.code === 'structure-unspellable')
  if (structures.some((node) => node === null || node.type === 'document')) return
  for (const node of lineEndCrs(group, new Set(structures as Node[]))) lose(w, node, 'value')
}

/** The blocks written in the place of `node`, which is lost, or null where it is written itself. */
export function writtenInPlace(w: RepairWriter, node: Node): readonly Node[] | null {
  if (node.type === 'section') return node.children
  return node.type === 'block_extension' && isLostWhole(w, node) ? node.fallback : null
}

function loseAttributes(w: RepairWriter, node: ParagraphNode): void {
  if (node.attrs !== undefined) lose(w, node, 'attrs')
  if (node.lang !== undefined) lose(w, node, 'lang')
}

/** Whether the attributes and the language that the paragraph `node` has are reported. */
function holdsAttributeLoss(w: RepairWriter, node: ParagraphNode): boolean {
  return (node.attrs === undefined || w.lost.holds(node, 'attrs')) && (node.lang === undefined || w.lost.holds(node, 'lang'))
}

/** Whether the paragraph `node` of one text, so without a soft break, has its attributes reported. */
function isReported(w: RepairWriter, node: ParagraphNode): boolean {
  return node.children.length === 1 && node.children[0]!.type === 'text' && holdsAttributeLoss(w, node)
}

/** Reports the soft breaks in the blank lines that start and end the paragraph `node`. */
function loseEdgeBreaks(w: RepairWriter, node: ParagraphNode): void {
  if (isLostWhole(w, node)) return
  for (const child of edgeBreaks(node.children)) lose(w, child, null)
}

function loseEdgesOf(w: RepairWriter, node: ParagraphNode, inLost: boolean): void {
  if (isReported(w, node)) return
  const inFront = hasAttributeLine(node) && losesAttributeLine(node, inLost)
  if (inFront) loseAttributes(w, node)
  if (inLost || inFront) loseEdgeBreaks(w, node)
}

/**
 * Reports the attributes of each paragraph of `group` that starts with an empty line, in front of which its attribute line reads as
 * text, with the breaks around it, and those breaks below a lost block. The comparison does not reach them there, nor the
 * attributes beside one.
 */
function loseEdges(w: RepairWriter, group: readonly Node[]): void {
  const pending = [...group]
  // The nodes from here on stand below a lost block. They are read first, so the rest of `pending` is not below one.
  let lostFrom = Infinity
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const inLost = pending.length >= lostFrom
    if (!inLost) lostFrom = Infinity
    if (node.type === 'paragraph') {
      loseEdgesOf(w, node, inLost)
      continue
    }
    const inPlace = writtenInPlace(w, node)
    if (node.type === 'table' || (inPlace === null && writesSource(node))) continue
    if (!inLost && inPlace !== null) lostFrom = pending.length
    pushAll(pending, inPlace ?? childNodes(node))
  }
}

/** A line without the indent and the quote marks in front of it. */
export const contentOfLine = (line: string): string => line.replace(/^[ \t>]+/u, '')

/** Whether the first line of `lines` from `at` on that is no comment line is empty. Its line ending takes one CR. */
function isEmptyFrom(lines: readonly string[], at: number): boolean {
  let line = contentOfLine(lines[at] ?? '')
  while (line.startsWith(LINE_COMMENT)) line = contentOfLine(lines[++at] ?? '')
  return /^[ \t]*\r?$/u.test(line)
}

/** Adds `item` to the list of `key`. */
function addTo<T>(lists: Map<string, T[]>, key: string, item: T): void {
  const list = lists.get(key)
  if (list === undefined) lists.set(key, [item])
  else list.push(item)
}

/** A block of a written group. */
interface WrittenBlock {
  readonly node: Node
  /** Whether it stands below a lost block that is not written as its content, whose report covers what is in it. */
  readonly isCovered: boolean
}

/** The blocks of `group` and below in document order, without those of a caption or a table. */
function blocksOf(w: RepairWriter, group: readonly Node[]): WrittenBlock[] {
  const found: WrittenBlock[] = []
  const pending = group.map((node): WrittenBlock => ({ node, isCovered: false })).reverse()
  for (let block = pending.pop(); block !== undefined; block = pending.pop()) {
    found.push(block)
    const { node, isCovered } = block
    if (isInlineParent(node) || node.type === 'table') continue
    const inPlace = writtenInPlace(w, node)
    const below = isCovered || (inPlace === null && isLostWhole(w, node))
    pushReversed(pending, (inPlace ?? childNodes(node)).map((child) => ({ node: child, isCovered: below })))
  }
  return found
}

/** The brace block that ends `line` and stands behind a blank or alone, if any. */
function endingBlock(line: string): string | undefined {
  return line.endsWith('}') ? /(?:^|[ \t])(\{.*)$/u.exec(line)?.[1] : undefined
}

/** The brace blocks that end the lines of the value of `node`, in order. */
function endingBlocksIn(node: Node): string[] {
  if (!('value' in node) || typeof node.value !== 'string' || !node.value.includes('}')) return []
  return node.value.split('\n').flatMap((line) => endingBlock(line) ?? [])
}

/** The attribute line that a block writes, or the empty string. It is passed in to stay out of the import cycle of the writer. */
type AttributeLineOf = (node: Node) => string

/** The paragraphs of `blocks` whose attribute line stands in front of an empty line, behind the comment lines below it. */
function paragraphsInFront(lines: readonly string[], blocks: readonly WrittenBlock[], attributeLineOf: AttributeLineOf): Set<Node> {
  const written = new Map<string, number[]>()
  lines.forEach((line, at) => {
    const block = endingBlock(line)
    if (block !== undefined) addTo(written, block, at)
  })
  const hosts = new Map<string, (Node | null)[]>()
  for (const { node } of blocks) {
    const own = attributeLineOf(node)
    if (own !== '') addTo(hosts, own, node)
    for (const block of endingBlocksIn(node)) addTo(hosts, block, null)
  }
  const found = new Set<Node>()
  for (const [block, nodes] of hosts) {
    const places = written.get(block) ?? []
    // The lines are known where each block that ends with this one has its own.
    if (places.length !== nodes.length) continue
    nodes.forEach((node, at) => { if (node?.type === 'paragraph' && isEmptyFrom(lines, places[at]! + 1)) found.add(node) })
  }
  return found
}

/** Whether the paragraph `node` can lose its attributes to an empty line, which has no report yet. */
function canLoseAttributes(w: RepairWriter, node: Node): node is ParagraphNode {
  return node.type === 'paragraph' && !isLostWhole(w, node) && hasAttributeLine(node) && !holdsAttributeLoss(w, node) &&
    losesAttributeLine(node, true)
}

/**
 * C2-W-117: reports the attributes of the paragraphs of the written `group` whose attribute line stands in front of an empty line,
 * where it reads as text, with the breaks around each. The comparison does not reach one behind another block that is lost there.
 */
export function loseAttributeLines(w: RepairWriter & Pick<Writer, 'lines'>, group: readonly Node[],
  attributeLineOf: AttributeLineOf): void {
  const blocks = blocksOf(w, group)
  const open = blocks.flatMap(({ node, isCovered }) => !isCovered && canLoseAttributes(w, node) ? [node] : [])
  if (open.length === 0) return
  const inFront = paragraphsInFront(w.lines, blocks, attributeLineOf)
  for (const node of open) {
    if (!inFront.has(node)) continue
    loseAttributes(w, node)
    loseEdgeBreaks(w, node)
  }
}
