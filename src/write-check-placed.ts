// C2-B-067, C2-W-088: a description list that no term opens is read as the lines of other blocks. Where these blocks
// depend on more than its paragraphs, each line of the tree is found in the written source and compared with what the
// parse holds there. What stands between these lines, as the marker of a list or a quote, is taken as the parse has it.
import { CLOSING_MARKS } from './write-closing-marks.ts'
import { pushAll, pushReversed } from './arrays.ts'
import {
  captionedFence, type CellParagraphNode, childNodes, type Inline, inlineTitleOf, isBreak, isInlineParent, type Node, type ParagraphNode,
  type TableRowNode, writtenCaption,
} from './ast.ts'
import { titleQuotes } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'
import { utf8Length } from './positions.ts'
import type { Cursor } from './write-inline-compare.ts'
import { withoutEndBreaks } from './write-leaf-end.ts'
import { IN_CELL } from './write-inline-flags.ts'

/** What the comparison takes from the writer. */
interface Tools {
  readonly write: (nodes: readonly Inline[], flags: number) => string
  readonly compare: (e: ParagraphNode, a: ParagraphNode) => void
  readonly escapeLineStart: (nodes: readonly Inline[], owner: Inline) => void
}

/** The inlines of one line of the tree, and the bytes they take in the source. */
interface PlacedLine {
  readonly nodes: readonly Inline[]
  readonly start: number
  readonly end: number
  /** The first byte of its nodes, as far as known. */
  readonly places: readonly [Node, number][]
}

/** Where a line of the tree stands, and so what follows it in the source. */
type Slot = 'line' | 'cell' | 'title'

const BEHIND: Readonly<Record<Slot, RegExp>> = {
  line: /[ \t]*\\?\n/y,
  // C2-L-035: a hard break leaves a backslash at the end of its cell.
  cell: /[ \t]*(?:\\[ \t]*)?[|\n]/y,
  title: /"/y,
}

const ANYTHING = /(?:)/y

/** Searches without a result before no further line is looked for, so that the search stays linear (C2-W-010). */
const MAX_MISSES = 8

const LF = 10
const DECODER = new TextDecoder()
const ENCODER = new TextEncoder()

/** What the source holds in one line, or a part of it beside a node over a blank line. */
interface LinePart {
  readonly nodes: readonly Inline[]
  readonly slot: Slot
  /** Whether it goes on behind another part of its line, and whether another part follows it there. */
  readonly behindPart: boolean
  readonly beforePart: boolean
}

/** A line of the tree, or the text of a block that holds no inlines, which is only passed over. */
type TreeLine = LinePart | string

/** The lines of `blocks` in the order of the source. */
function treeLines(blocks: readonly Node[]): TreeLine[] {
  const lines: TreeLine[] = []
  const pending: [Node, Slot][] = []
  const addAll = (nodes: readonly Node[], slot: Slot): void => pushReversed(pending, nodes.map((node): [Node, Slot] => [node, slot]))
  addAll(blocks, 'line')
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, slot] = next
    // C2-N-081: the source does not hold the children of an include.
    if (node.type === 'include') continue
    const title = inlineTitleOf(node)
    if (title !== undefined) lines.push(wholeLine(title, 'title'))
    const caption = writtenCaption(node)
    if (caption !== undefined) addAll([caption], 'line')
    const own = ownLines(node, slot)
    if (own === null) addAll(childNodes(node), node.type === 'table_cell' ? 'cell' : slot)
    else pushAll(lines, own)
  }
  return lines
}

/** The lines of `node`, or null where it holds blocks that have their own. */
function ownLines(node: Node, slot: Slot): TreeLine[] | null {
  const opaque = opaqueText(node)
  if (opaque !== undefined) return [opaque]
  if (node.type === 'table_row' && node.children.every((cell) => cell.children.every(isCellText))) return rowLines(node)
  return isInlineParent(node) ? brokenLines(node.children, isBreak).flatMap((line) => lineParts(line, slot)) : null
}

/** The text of a block that the parse reads no inlines in. */
function opaqueText(node: Node): string | undefined {
  const block = captionedFence(node) ?? node
  if (block.type === 'comment') {
    if (block.form === 'braced') return undefined
    return block.form === 'line' ? block.value.replaceAll('\n', ' ') : block.value
  }
  return block.type === 'code_block' || block.type === 'raw_block' ? block.value : undefined
}

function isCellText(block: Node): block is CellParagraphNode {
  return block.type === 'cell_paragraph'
}

/**
 * C2-L-035: a cell breaks only at a hard break, and what follows the break stands in the next row of the source. A blank
 * line in a node is written as spaces, so it parts nothing.
 */
function rowLines(row: TableRowNode): TreeLine[] {
  const cells = row.children.map((cell) => cell.children.filter(isCellText).flatMap((block) =>
    brokenLines(block.children, isRowEnd)))
  const rows = Math.max(0, ...cells.map((lines) => lines.length))
  return Array.from({ length: rows }, (_, at) =>
    cells.flatMap(({ [at]: line }) => line === undefined ? [] : [wholeLine(line, 'cell')])).flat()
}

function wholeLine(nodes: readonly Inline[], slot: Slot): LinePart {
  return { nodes, slot, behindPart: false, beforePart: false }
}

function isRowEnd(node: Inline): boolean {
  return node.type === 'hard_break'
}

function brokenLines(nodes: readonly Inline[], isLineEnd: (node: Inline) => boolean): Inline[][] {
  const lines: Inline[][] = [[]]
  for (const node of nodes) {
    if (isLineEnd(node)) lines.push([])
    else lines.at(-1)?.push(node)
  }
  return lines
}

const BLANK_LINE = /\n[ \t\r]*\n/

/** Whether the source of `node` holds a blank line, which ends the block there. A code span has none (C2-W-016). */
export function holdsBlankLine(node: Node): boolean {
  if ('value' in node && node.type !== 'text' && node.type !== 'code' && BLANK_LINE.test(node.value)) return true
  // A text of the leaf itself has its own report. One in a mark takes the closer of the mark into the next block.
  return isInlineParent(node) && node.children.some((child) => holdsBlankLine(child) ||
    (child.type === 'text' && CLOSING_MARKS.has(node.type) && BLANK_LINE.test(child.value)))
}

/**
 * The parts of a line: a node over a blank line stands alone, since the parse has what follows it in another block. So
 * the marks of a node around it read as text, and its content is part of the line.
 */
function lineParts(line: readonly Inline[], slot: Slot): LinePart[] {
  const parts: Inline[][] = [[]]
  const add = (nodes: readonly Inline[]): void => {
    for (const node of nodes) {
      if (!holdsBlankLine(node)) parts.at(-1)?.push(node)
      else if (isInlineParent(node)) {
        parts.push([])
        add(node.children)
        parts.push([])
      } else parts.push([node], [])
    }
  }
  add(line)
  const held = parts.filter((nodes) => nodes.length > 0)
  return held.map((nodes, at) => ({ nodes, slot, behindPart: at > 0, beforePart: at < held.length - 1 }))
}

/** The lines of `blocks` that `region` holds, whose first byte is `from`. */
function placeLines(tools: Tools, region: string, blocks: readonly Node[], from: number): PlacedLine[] {
  const placed: PlacedLine[] = []
  let byte = from
  let cursor = 0
  // A body that is not found does not end the search: the texts behind it can still be found.
  const misses = { body: 0, line: 0 }
  for (const line of treeLines(blocks)) {
    const kind = typeof line === 'string' ? 'body' : 'line'
    if (misses[kind] === MAX_MISSES) continue
    const spelled = spelledLine(tools, line)
    if (spelled.trim() === '') continue
    const found = findSpelled(region, spelled, cursor, behindLine(line))
    if (found === null) {
      misses[kind]++
      continue
    }
    const start = byte + utf8Length(region.slice(cursor, found.start))
    byte = start + utf8Length(region.slice(found.start, found.end))
    cursor = found.end
    if (typeof line === 'string') continue
    const nodes = line.slot === 'cell' ? withoutEndBreaks(line.nodes) : line.nodes
    placed.push({ nodes, start, end: byte, places: nodePlaces(tools, line, region.slice(found.start, found.end), start) })
  }
  return placed
}

/** The places of the nodes of `line`, whose source `text` starts at the byte `start`: all of a cell, or the first. */
function nodePlaces(tools: Tools, line: LinePart, text: string, start: number): [Node, number][] {
  const [first] = line.nodes
  if (line.slot !== 'cell' || line.nodes.length < 2) return first === undefined ? [] : [[first, start]]
  const places: [Node, number][] = []
  let cursor = 0
  let byte = start
  for (const node of line.nodes) {
    const spelled = spelledLine(tools, wholeLine([node], 'cell'))
    const at = spelled === '' ? -1 : text.indexOf(spelled, cursor)
    if (at < 0) continue
    byte += utf8Length(text.slice(cursor, at))
    places.push([node, byte])
    byte += utf8Length(spelled)
    cursor = at + spelled.length
  }
  return places
}

function behindLine(line: TreeLine): RegExp {
  if (typeof line === 'string') return BEHIND.line
  return line.beforePart ? ANYTHING : BEHIND[line.slot]
}

function spelledLine(tools: Tools, line: TreeLine): string {
  if (typeof line === 'string') return withoutBlankEnds(line)
  const written = tools.write(line.nodes, line.slot === 'cell' ? IN_CELL : 0)
  // C2-L-035: a cell writes a soft break as a space.
  const spelled = line.slot === 'cell' ? written.replaceAll('\n', ' ') : written
  return withoutBlankEnds(line.slot === 'title' ? titleQuotes(spelled) : spelled, line.behindPart, line.beforePart)
}

/** `line` without the spaces and tabs around it, which the source or its parse may not hold (C2-B-027), beside no other part. */
function withoutBlankEnds(line: string, behindPart = false, beforePart = false): string {
  const isBlank = (at: number): boolean => line[at] === ' ' || line[at] === '\t'
  let start = 0
  let end = line.length
  while (!behindPart && isBlank(start)) start++
  while (!beforePart && end > start && isBlank(end - 1)) end--
  return line.slice(start, end)
}

/** Whether this round already asked for an escape or a form in `nodes`: a second repair of one opener takes another character. */
function isRepaired(c: Check, forms: ReadonlySet<Node>, nodes: readonly Node[]): boolean {
  return nodes.some((node) => forms.has(node) || (node.type === 'text' && c.marks.has(node)) || isRepaired(c, forms, childNodes(node)))
}

/** Where `spelled` stands from `cursor` on. A break in one of its nodes puts the prefix of the block before each further line. */
function findSpelled(region: string, spelled: string, cursor: number, behind: RegExp): { start: number, end: number } | null {
  let start: number | null = null
  let end = cursor
  const all = spelled.split('\n')
  const lines = all.map((line, at) => withoutBlankEnds(line, at === 0, at === all.length - 1)).filter((line) => line !== '')
  for (const [at, line] of lines.entries()) {
    const found = findLine(region, line, end, at === lines.length - 1 ? behind : BEHIND.line)
    if (found < 0) return null
    start ??= found
    end = found + line.length
  }
  return start === null ? null : { start, end }
}

function findLine(source: string, spelled: string, cursor: number, behind: RegExp): number {
  for (let at = source.indexOf(spelled, cursor); at >= 0; at = source.indexOf(spelled, at + 1)) {
    behind.lastIndex = at + spelled.length
    if (behind.test(source)) return at
  }
  return -1
}

/** A block of the parse without blocks of its own, or a title, with the bytes it takes. */
interface ParsedLeaf {
  readonly content: readonly Inline[]
  readonly start: number
  readonly end: number
}

/** The leaves of the parsed `blocks` in the order of the source. */
function parsedLeaves(blocks: readonly Node[]): ParsedLeaf[] {
  const leaves: ParsedLeaf[] = []
  const pending = [...blocks].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const title = inlineTitleOf(node) ?? []
    pushAll(leaves, spannedLeaf(title))
    const caption = writtenCaption(node)
    if (caption !== undefined) pending.push(caption)
    const content = isInlineParent(node) ? node.children : []
    const blocks = content.length === 0 ? childNodes(node) : []
    if (blocks.length > 0) pushReversed(pending, blocks)
    else if (node.pos !== undefined) leaves.push({ content, start: node.pos.startOffset, end: node.pos.endOffset })
    // C2-L-035: a cell across rows has no position, and the lines of the next cell stand between its own.
    else pushAll(leaves, brokenLines(content, isRowEnd).flatMap(spannedLeaf))
  }
  return leaves.sort((one, other) => one.start - other.start)
}

/** The leaf that `content` takes by the positions of its nodes. */
function spannedLeaf(content: readonly Inline[]): ParsedLeaf[] {
  const [start, end] = [content[0]?.pos?.startOffset, content.at(-1)?.pos?.endOffset]
  return start === undefined || end === undefined ? [] : [{ content, start, end }]
}

/** One comparison of placed lines with the leaves of the parse. */
class PlacedComparison {
  private readonly tools: Tools
  private readonly bytes: Uint8Array
  private readonly lines: readonly PlacedLine[]
  private next = 0
  /** The nodes that only the parse has. */
  readonly standIns = new Set<Node>()
  /** The first byte of the nodes that start a line or stand between two. */
  readonly places = new Map<Node, number>()

  constructor(tools: Tools, bytes: Uint8Array, lines: readonly PlacedLine[]) {
    this.tools = tools
    this.bytes = bytes
    this.lines = lines
  }

  leaf({ content, start, end }: ParsedLeaf): void {
    this.openers(start, content[0]?.pos?.startOffset ?? null)
    const from = this.next
    while ((this.lines[this.next]?.start ?? Infinity) < end) this.next++
    if (from === this.next || content.length === 0) return
    const children = this.expected(content, this.lines.slice(from, this.next))
    this.tools.compare(this.standIn({ type: 'paragraph', children }), { type: 'paragraph', children: [...content] })
  }

  /** C2-W-092: the lines whose start is the marker of the block of the parse at `leaf`, whose content starts at `content`. */
  private openers(leaf: number, content: number | null): void {
    for (let line = this.lines[this.next]; line !== undefined; line = this.lines[++this.next]) {
      const isOpener = line.start < leaf || (content === null ? line.start === leaf : line.start < content && line.end > content)
      if (!isOpener) return
      if (line.nodes[0] !== undefined) this.tools.escapeLineStart(line.nodes, line.nodes[0])
    }
  }

  /** The children `parsed` of a leaf with the nodes of `lines` in the place of what these were read as. */
  private expected(parsed: readonly Inline[], lines: readonly PlacedLine[]): Inline[] {
    const nodes: Inline[] = []
    let at = 0
    let end = 0
    const start = parsed[0]?.pos?.startOffset ?? 0
    // An attribute line of the tree that the parse took for the paragraph below it.
    for (let line = lines[at]; line !== undefined && line.start < start; line = lines[++at]) {
      pushAll(nodes, line.nodes)
      nodes.push(this.standIn({ type: 'soft_break' }))
    }
    for (const child of parsed) {
      if (child.pos === undefined) continue
      const { startOffset, endOffset } = child.pos
      end = Math.max(end, startOffset)
      for (let line = lines[at]; line !== undefined && line.start < endOffset; line = lines[++at]) {
        pushAll(nodes, this.sourceText(end, line.start))
        pushAll(nodes, this.placed(line))
        end = line.end
      }
      if (end === startOffset) nodes.push(this.place(this.standIn(child), end))
      else pushAll(nodes, this.sourceText(end, endOffset))
      end = Math.max(end, endOffset)
    }
    return nodes
  }

  private sourceText(from: number, to: number): Inline[] {
    if (from >= to) return []
    return [this.place(this.standIn({ type: 'text', value: DECODER.decode(this.bytes.subarray(from, to)) }), from)]
  }

  private placed({ nodes, places }: PlacedLine): readonly Inline[] {
    for (const [node, start] of places) this.place(node, start)
    return nodes
  }

  private place<T extends Node>(node: T, start: number): T {
    if (!this.places.has(node)) this.places.set(node, start)
    return node
  }

  private standIn<T extends Node>(node: T): T {
    this.standIns.add(node)
    return node
  }
}

/** Where `node` of the parse starts, or infinity behind its last node. */
function firstByte(node: Node | undefined): number {
  return node === undefined ? Infinity : node.pos?.startOffset ?? -1
}

/**
 * Moves the cursor behind a difference to the next node of a known place where a node of the parse starts too. False where
 * there is none, and then there is none for a later difference of these lists either.
 */
export function resumeByPlace(c: Check, es: readonly Node[], as: readonly Node[], at: Cursor): boolean {
  const failed = as[at.j]?.pos
  if (!at.hasPlaces || c.places === null || failed === undefined) return false
  let j = at.j
  for (let i = at.i + 1; i < es.length; i++) {
    const node = es[i]
    const place = node && c.places.get(node)
    if (place === undefined || place < failed.endOffset) continue
    while (firstByte(as[j]) < place) j++
    if (firstByte(as[j]) !== place) continue
    Object.assign(at, { i, j, vi: 0, aj: 0 })
    return true
  }
  at.hasPlaces = false
  return false
}

/**
 * Compares the lines of `es`, among them a lost list, with the blocks `as` of the parse that hold them. It only asks for
 * escapes and forms: a node that does not read back is part of the loss of its list. `forms` are those already asked for `es`.
 */
export function comparePlaced(c: Check, es: readonly Node[], as: readonly Node[], forms: ReadonlySet<Node>, tools: Tools): void {
  const [from, to] = [as[0]?.pos?.startOffset, as.at(-1)?.pos?.endOffset]
  if (c.source === null || from === undefined || to === undefined) return
  const bytes = c.bytes ??= ENCODER.encode(c.source)
  const lineEnd = bytes.indexOf(LF, to)
  const region = DECODER.decode(bytes.subarray(from, lineEnd < 0 ? bytes.length : lineEnd + 1))
  const lines = placeLines(tools, region, es, from).filter(({ nodes }) => !isRepaired(c, forms, nodes))
  const comparison = new PlacedComparison(tools, bytes, lines)
  const { losses, misaligned } = c
  const before = { escapes: c.escapes.length, forms: c.forms.length }
  c.losses = []
  c.places = comparison.places
  for (const leaf of parsedLeaves(as)) comparison.leaf(leaf)
  c.places = null
  c.losses = losses
  c.misaligned = misaligned
  const { standIns } = comparison
  pushAll(c.escapes, c.escapes.splice(before.escapes).filter(([node]) => !standIns.has(node)))
  pushAll(c.forms, c.forms.splice(before.forms).filter((node) => !standIns.has(node)))
}
