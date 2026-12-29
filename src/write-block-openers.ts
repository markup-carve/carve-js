// Map written paragraph content to readback block openers.
import { BRACKET_OPEN, CELL_PIPE, DASH_OFFSET, DASH_START, DIV_FENCE } from './write-tables.ts'
import { pushAll } from './arrays.ts'
import {
  childNodes, captionOf, isBreak, isInlineParent, type CellParagraphNode, type CitationDefinitionNode,
  type DefinitionTermNode, type DocumentNode, type HeadingNode, type LineNode, type Node, type ParagraphNode, type TextNode,
  writtenInlines,
} from './ast.ts'
import { unitBytes } from './positions.ts'
import { hasLineEndCrs, lineEndCrs } from './write-line-end-cr.ts'
import { AT_PAIRED_END, withSpelledEnd, writeInline, writeInlines } from './write-inline.ts'
import { writesFallback } from './write-pairs.ts'
import { writerEqual } from './write-plan-readback.ts'
import { parseChunk } from './write-readback.ts'
import { columnOffset, PLACE_COLUMNS } from './write-state.ts'
import { isAsciiAlphanumeric } from './unicode.ts'
import type { Check } from './write-check-state.ts'
import { escapeAt } from './write-compare-values.ts'
import { BRACKETED, contentFlag, leadingTexts, joinedValue, openerOffsets, escapeLineStart } from './write-check-openers.ts'
import { isBlankCrParagraph } from './write-check-cr-lines.ts'
import { interruptsParagraph, openerShift } from './write-check-forest.ts'
import { readsIntoCloser } from './write-inline-compare.ts'

const ENCODER = new TextEncoder()

/** A block that directly holds inline content: the unit of a C2-W-088 kind round. */
export type LeafBlock = ParagraphNode | CellParagraphNode | HeadingNode | DefinitionTermNode | LineNode | CitationDefinitionNode

const LEAF_BLOCKS: ReadonlySet<string> = new Set<LeafBlock['type']>(
  ['paragraph', 'cell_paragraph', 'heading', 'definition_term', 'line', 'citation_definition'])

export function isLeafBlock(node: Node): node is LeafBlock {
  return LEAF_BLOCKS.has(node.type)
}

/** A text of the tree as written in a paragraph: the node holding it and its range in the written content. */
interface WrittenText {
  node: TextNode
  owner: Node
  start: number
  end: number
  /** The text stands in the label of a link directly behind another text. */
  behindText: boolean
  offsets?: Int32Array
}

/** Where the inline nodes of the tree stand in the written content of a paragraph. */
interface WrittenMap {
  texts: WrittenText[]
  /** The type and content offset of every other inline node. */
  held: Set<string>
  spans: Map<Node, [number, number]>
}

// Each level of nesting writes its subtree again.
const MAP_DEPTH = 64

function mapWritten(c: Check, owner: Node, nodes: readonly Node[], content: string, from: number, to: number, depth: number,
  map: WrittenMap, flags = c.flags, behindText = false): void {
  let at = from
  let before: Node | undefined
  for (const node of nodes) {
    const spelled = writeInline(c.w, node, flags)
    if (spelled === '') continue
    const start = content.indexOf(spelled, at)
    if (start < 0 || start + spelled.length > to) return
    const end = start + spelled.length
    at = end
    map.spans.set(node, [start, end])
    if (node.type === 'text') map.texts.push({ node, owner, start, end, behindText })
    else if (!isBreak(node)) {
      map.held.add(`${node.type} ${start}`)
      const inner = contentOf(node)
      if (depth < MAP_DEPTH && inner !== null) {
        mapWritten(c, node, inner, content, start + labelStart(node, spelled), end, depth + 1, map, pairFlags(node, flags),
          inLateLabel(node, before, behindText))
      }
    }
    before = node
  }
}

/** The nodes written for `node`: a lost ruby is its pairs, an extension without a source its fallback (C2-A-175, C2-X-023). */
function contentOf(node: Node): readonly Node[] | null {
  if (node.type === 'ruby') return writtenInlines(node)
  if (node.type === 'inline_extension' && writesFallback(node)) return node.fallback ?? node.children
  return isInlineParent(node) ? node.children : null
}

/** Whether the content of `node` stands in the label of a link directly behind a text; `outer` answers for `node` itself. */
function inLateLabel(node: Node, before: Node | undefined, outer: boolean): boolean {
  return BRACKETED.has(node.type) ? node.type === 'link' && before?.type === 'text' : outer
}

/** Where the label of a bracketed node starts in its spelling, so that a label starting with `[` is not found on the opener. */
function labelStart(node: Node, spelled: string): number {
  if (!BRACKETED.has(node.type) || (node.type === 'link' && !spelled.startsWith(BRACKET_OPEN))) return 0
  return spelled.indexOf(BRACKET_OPEN) + BRACKET_OPEN.length
}

/** C2-W-069, C2-W-070: an emphasis or strong inside a pair of its kind is braced, so its content is written with that pair's flags. */
function pairFlags(node: Node, flags: number): number {
  // C2-I-089: in a note a caret stays bare. The loss of a wrapper is no sign that the note did not form (escapeNoteCaret).
  const inside = node.type === 'emphasis' || node.type === 'strong' ||
    (node.type === 'inline_footnote' && holdsLostWrapper(node) && !losesCloser(node))
  return inside ? (flags & ~AT_PAIRED_END) | contentFlag(node.type) : flags
}

/** C2-I-077: whether a line comment inside `node` takes the closer behind it, so that the note does not form. */
function losesCloser(node: Node): boolean {
  const children = childNodes(node)
  return children.some((child, at) => {
    const next = children[at + 1]
    return isLineComment(child) ? next === undefined || !isBreak(next) : losesCloser(child)
  })
}

/** Whether a node inside `node` is written as its content, because it has no spelling (C2-A-175, C2-X-023). */
function holdsLostWrapper(node: Node): boolean {
  return childNodes(node).some((child) => child.type === 'ruby' || child.type === 'small_caps' ||
    (child.type === 'inline_extension' && writesFallback(child)) || holdsLostWrapper(child))
}

/** The offset in the value of `t` of the character its spelling holds at content offset `at`; -1 for an added backslash. */
function valueOffset(content: string, t: WrittenText, at: number): number {
  if (t.offsets === undefined) {
    const offsets = new Int32Array(t.end - t.start)
    offsets.fill(-1)
    const value = t.node.value
    for (let si = t.start, vi = 0; si < t.end && vi < value.length; si++) {
      if (content[si] !== value[vi]) continue
      offsets[si - t.start] = vi++
    }
    t.offsets = offsets
  }
  return t.offsets[at - t.start] ?? -1
}

/**
 * Each line of the written `content` behind the prefix its line of the source holds, from the byte `start` on: its
 * content offset, the source byte where it starts there, and the line. Null where a line is not there.
 */
function contentLines(c: Check, start: number, content: string): [number, number, string, boolean][] | null {
  const source = c.source!
  return (c.ascii ??= /^[\x00-\x7f]*$/.test(source)) ?
    asciiContentLines(source, start, content) : unicodeContentLines(c, start, content)
}

/** Use the leaf's own line unless it holds attributes before the first inline line. */
function leafContentLines(c: Check, a: Node, content: string): [number, number, string, boolean][] | null {
  const start = a.pos?.startOffset
  if (start === undefined) return null
  const atStart = contentLines(c, start, content)
  if (atStart !== null) return atStart
  const firstInline = childNodes(a)[0]?.pos?.startOffset
  return firstInline === undefined || firstInline === start ? null : contentLines(c, firstInline, content)
}

/** ASCII offsets are UTF-8 byte offsets, so no per-line encoding or byte-by-byte comparison is needed. */
function asciiContentLines(source: string, start: number, content: string): [number, number, string, boolean][] | null {
  let lineStart = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1
  let contentAt = 0
  const lines: [number, number, string, boolean][] = []
  for (const part of content.split('\n')) {
    const found = source.indexOf('\n', lineStart)
    const lineEnd = found < 0 ? source.length : found
    let partStart = lineEnd - part.length
    if (partStart < lineStart || source.slice(partStart, lineEnd) !== part) {
      // A table cell's content stops before the rest of its row.
      partStart = contentAt === 0 ? source.indexOf(part, Math.max(lineStart, start)) : -1
      if (partStart < 0 || partStart + part.length > lineEnd) return null
    }
    lines.push([contentAt, partStart, part, true])
    contentAt += part.length + 1
    lineStart = lineEnd + 1
  }
  return lines
}

/** The UTF-8 mapping of a paragraph that contains multibyte characters. */
function unicodeContentLines(c: Check, start: number, content: string): [number, number, string, boolean][] | null {
  const bytes = c.bytes ??= ENCODER.encode(c.source!)
  let lineStart = start === 0 ? 0 : bytes.lastIndexOf(0x0a, start - 1) + 1
  let contentAt = 0
  const lines: [number, number, string, boolean][] = []
  for (const part of content.split('\n')) {
    const found = bytes.indexOf(0x0a, lineStart)
    const lineEnd = found < 0 ? bytes.length : found
    const want = ENCODER.encode(part)
    let partStart = lineEnd - want.length
    if (partStart < lineStart || !bytesAt(bytes, partStart, want)) {
      partStart = contentAt === 0 ? bytesIndexOf(bytes, want, Math.max(lineStart, start), lineEnd) : -1
      if (partStart < 0) return null
    }
    lines.push([contentAt, partStart, part, false])
    contentAt += part.length + 1
    lineStart = lineEnd + 1
  }
  return lines
}

function bytesAt(bytes: Uint8Array, at: number, want: Uint8Array): boolean {
  for (let k = 0; k < want.length; k++) if (bytes[at + k] !== want[k]) return false
  return true
}

/** The first byte offset from `from` at which `want` ends by `end`; -1 where there is none. */
function bytesIndexOf(bytes: Uint8Array, want: Uint8Array, from: number, end: number): number {
  for (let at = from; at + want.length <= end; at++) if (bytesAt(bytes, at, want)) return at
  return -1
}

/** The content offset of the source byte `at`, where a line of `contentLines` holds it; -1 otherwise. */
function toContent(lines: readonly [number, number, string, boolean][], at: number): number {
  let low = 0
  let high = lines.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (lines[middle]![1] <= at) low = middle + 1
    else high = middle
  }
  const line = lines[low - 1]
  if (line === undefined) return -1
  const [contentAt, byte, part, ascii] = line
  if (ascii) return at - byte < part.length || part.length === 0 && at === byte ? contentAt + at - byte : -1
  let units = 0
  for (let bytes = byte; bytes < at; units++) {
    if (units >= part.length) return -1
    bytes += unitBytes(part, units)
  }
  return units < part.length || part.length === 0 && units === 0 ? contentAt + units : -1
}

/**
 * C2-W-088: every construct the parse holds and the tree does not is reported, also behind a difference the
 * comparison of the paragraph `e` could not resync (carve#6802). Each inline construct of the parse `a` whose opener
 * lies on a text of the tree behind the node of the stop, where the tree holds no node of its type, reports its opener.
 */
export function reportUnheld(c: Check, e: LeafBlock, a: Node): void {
  const stop = c.stopNode
  if (c.source === null || a.pos === undefined || !c.stageB &&
    (stop === null || !opensFrom(childNodes(a), c.stopByte))) return
  const own = writtenChildren(e)
  const children = e.type === 'cell_paragraph' ? own : withSpelledEnd(own, c.flags)
  const content = writeInlines(c.w, children, c.flags)
  // C2-W-022: no parse gives the lost space back, so its leaf is written for its escapes only.
  if (children !== own) return
  const lines = leafContentLines(c, a, content)
  if (lines === null) return
  const map: WrittenMap = { texts: [], held: new Set(), spans: new Map() }
  mapWritten(c, e, children, content, 0, content.length, 0, map)
  const span = stop === null ? undefined : map.spans.get(stop)
  if (!c.stageB && span === undefined) return
  const behind = c.stageB ? 0 : (span?.[1] ?? 0)
  reportUnheldNodes(c, map, lines, content, behind, a)
}

/** C2-B-024: the line comments that end a line of a line block are written as lazy lines below its content. */
function writtenChildren(e: LeafBlock): readonly Node[] {
  if (e.type !== 'line') return e.children
  let end = e.children.length
  while (end > 1 && isLineComment(e.children[end - 1])) end--
  return end === e.children.length ? e.children : e.children.slice(0, end)
}

function isLineComment(node: Node | undefined): boolean {
  return node?.type === 'comment' && node.form === 'line'
}

/** Visit all nested constructs in Stage B, including those past the first mismatch. */
function reportUnheldNodes(c: Check, map: WrittenMap, lines: readonly [number, number, string, boolean][],
  content: string, behind: number, a: Node): void {
  const pending = [...childNodes(a)].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const opener = unheldOpener(map, lines, content, node, behind)
    if (c.stageB) pushAll(pending, [...childNodes(node)].reverse())
    if (opener === null) {
      if (!c.stageB) pushAll(pending, [...childNodes(node)].reverse())
      continue
    }
    const [text, offset] = opener
    // In Stage B, a nested construct on literal bracket content reports its kind; a case-five repair alone does not.
    if (!c.stageB && text.node.value[offset] === BRACKET_OPEN && BRACKETED.has(text.owner.type)) continue
    const place = constructEscape(c, text, offset, node.type === 'link' && text.behindText)
    if (place !== undefined) c.constructs.add(place)
  }
}

/** The escape that reports the construct opening at `offset`, if that opener takes or already holds one. */
function constructEscape(c: Check, { node, owner }: WrittenText, offset: number, late: boolean): [TextNode, number] | undefined {
  if (readsIntoCloser(owner, [node, offset])) return undefined
  if (escapeAt(c, node, offset)) return c.escapes.at(-1)
  return rowEscape(c, node, offset) ?? (late ? lateLinkEscape(c, node, offset) : undefined)
}

/**
 * C2-W-088: the parse opened a link on a bracket in the label of a tree link, whose own bracket then reads as text behind
 * the text before it. The case-five backslash on the inner bracket does not cancel the kind of that late link.
 */
function lateLinkEscape(c: Check, node: TextNode, at: number): [TextNode, number] | undefined {
  const place = c.stageB ? c.labelBrackets.get(node)?.get(at) : undefined
  if (place !== undefined) c.closers.delete(place)
  return place
}

/** C2-W-088: a row backslash of the bare round (carve#7900) does not cancel the kind of the construct reported there. */
function rowEscape(c: Check, node: TextNode, at: number): [TextNode, number] | undefined {
  if (!c.stageB) return undefined
  for (const place of c.bareRows) if (place[0] === node && place[1] === at) return place
  return undefined
}

/** Whether a construct of the parse `nodes` starts at the byte `from` or later. */
function opensFrom(nodes: readonly Node[], from: number): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const pos = node.pos
    if (pos === undefined || pos.endOffset <= from) continue
    if (node.type !== 'text' && node.type !== 'soft_break' && pos.startOffset >= from) return true
    pushAll(pending, childNodes(node))
  }
  return false
}

/** The tree text and value offset of the opener of the parse node `node`, where the tree holds no node of its type there. */
function unheldOpener(map: WrittenMap, lines: readonly [number, number, string, boolean][], content: string, node: Node,
  behind: number): [WrittenText, number] | null {
  if (node.type === 'text' || node.type === 'soft_break' || node.pos === undefined) return null
  const at = toContent(lines, node.pos.startOffset)
  if (at < behind || map.held.has(`${node.type} ${at}`)) return null
  const ownerOf = (offset: number): [WrittenText, number] | null => {
    let low = 0
    let high = map.texts.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (map.texts[middle]!.start <= offset) low = middle + 1
      else high = middle
    }
    const text = map.texts[low - 1]
    if (text === undefined || offset >= text.end) return null
    const value = valueOffset(content, text, offset)
    return value < 0 ? null : [text, value]
  }
  const shift = openerShift(node)
  return ownerOf(at + shift) ?? (shift > 0 ? ownerOf(at) : null)
}

/** The blocks of a parse, by the line they start on: paragraphs by place, other blocks by column. */
interface Starts {
  paragraphs: Set<number>
  columns: Map<number, Set<number>>
  /** For the line a paragraph starts on, its column and the line its container starts on (-1 for the document). */
  containers: Map<number, { container: number, column: number }>
  /** The first line on which the parse starts a div. */
  firstDiv: number
  /** The lines that start a line of a line block, which opened on an earlier line. */
  lineBlockLines: Set<number>
}

/** C2-B-091: a paragraph below attribute lines starts where its content does, which is the place the writer notes. */
function contentStart(block: Node): Node['pos'] {
  const attributed = block.type === 'paragraph' && (block.attrs !== undefined || block.lang !== undefined)
  return (attributed ? block.children[0]?.pos : undefined) ?? block.pos
}

/** Records the start of `block`, in a container that starts on the line `container`. */
function readStart(block: Node, offset: number, container: number, starts: Starts): void {
  const pos = block.pos
  if (pos === undefined) return
  const line = pos.startLine - offset
  if (block.type === 'paragraph') {
    // The block starts on its first attribute line, which is the line that opens it below a paragraph.
    starts.containers.set(line, { container, column: pos.startColumn - 1 })
    const content = contentStart(block) ?? pos
    starts.paragraphs.add((content.startLine - offset) * PLACE_COLUMNS + content.startColumn - 1)
    return
  }
  if (block.type === 'line') {
    starts.lineBlockLines.add(line)
    return
  }
  const columns = starts.columns.get(line) ?? new Set<number>()
  columns.add(pos.startColumn - 1)
  starts.columns.set(line, columns)
  if (block.type === 'div') starts.firstDiv = Math.min(starts.firstDiv, line)
}

/** The starts of the blocks below the parse `node`. */
function readStarts(node: Node, offset: number, starts: Starts): void {
  const container = node.pos === undefined ? -1 : node.pos.startLine - offset
  for (const block of childNodes(node)) {
    // C2-W-088: a row has the line kind `|`; its cells open nothing at the start of a line.
    if (block.type === 'table_cell') continue
    readStart(block, offset, container, starts)
    if (!isInlineParent(block)) readStarts(block, offset, starts)
    const caption = captionOf(block)
    if (caption !== undefined) readStarts(caption, offset, starts)
  }
}

/** Whether the text at the start of a line has the shape of a block opener: punctuation, or a marker of digits or letters. */
export function hasOpenerShape(nodes: readonly Node[], from: number): boolean {
  const node = nodes[from]
  const value = joinedValue(leadingTexts(nodes, from))
  if (value === '') return node !== undefined && node.type !== 'text'
  // A pipe needs another pipe to close a row (C2-B-166); one pipe opens no block.
  if (value[0] === CELL_PIPE && value.indexOf(CELL_PIPE, 1) < 0) return false
  return !isAsciiAlphanumeric(value.charCodeAt(0)) || openerOffsets(value).length > 1
}

/**
 * C2-W-090, C2-W-099: the character that takes the backslash of a block that starts at `at`: the delimiter of an
 * ordered marker, the second hyphen of a hyphen run, else the first character.
 */
function nestedOpener(value: string, at: number): number {
  if (value.startsWith(DASH_START, at)) return at + DASH_OFFSET
  let end = at
  while (end < value.length && isAsciiAlphanumeric(value.charCodeAt(end))) end++
  return end
}

/** Whether the escapes of this round already touch `node`. */
export function isPending(c: Check, node: Node | undefined): boolean {
  return node?.type === 'text' && c.marks.has(node)
}

/** The line feeds a node without children is written with: a code or math span can cross lines (C2-W-092). */
function lineFeedsIn(c: Check, node: Node): number {
  if (node.type === 'text' || 'children' in node) return 0
  const spelled = writeInline(c.w, node, c.flags)
  let count = 0
  for (let at = spelled.indexOf('\n'); at >= 0; at = spelled.indexOf('\n', at + 1)) count++
  return count
}

/**
 * Escapes the opener of each line of the paragraph `e`, written at `place`, at which the parse has a
 * block. A line can start inside an inline node, such as emphasis or an inline footnote over two lines.
 */
function escapeOpenerLines(c: Check, e: ParagraphNode, place: number, starts: Starts): void {
  const { paragraphs, columns } = starts
  const top = e.children
  // The parse starts the paragraph behind the blanks that are written in front of its first node.
  const blanks = top[0] === undefined ? undefined : c.w.lineBlanks.get(top[0])
  const reads = paragraphs.has(place + (blanks?.length ?? 0))
  if (!reads && hasOpenerShape(top, 0) && !isPending(c, top[0])) escapeLineStart(c, top, 0, e)
  let line = Math.floor(place / PLACE_COLUMNS)
  const firstLine = line
  const nested = (node: Node | undefined): void => {
    const opened = columns.get(line)
    if (opened === undefined || node?.type !== 'text') return
    const written = c.w.lines[line] ?? ''
    // The text stands behind the prefix of its line, which can hold the same characters, as the markers of `- - -`.
    const from = written.indexOf(node.value, line === firstLine ? columnOffset(written, place % PLACE_COLUMNS) : 0)
    const start = from >= 0 ? from : written.indexOf(node.value)
    if (start < 0) return
    for (const column of opened) {
      const offset = columnOffset(written, column) - start
      const at = offset < 0 ? -1 : nestedOpener(node.value, offset)
      if (at >= 0 && at < node.value.length && escapeAt(c, node, at)) {
        const known = c.ownEscapes.get(node) ?? new Set<number>()
        known.add(at)
        c.ownEscapes.set(node, known)
      }
    }
  }
  nested(top[0])
  const visit = (nodes: readonly Node[]): void => {
    for (let at = 0; at < nodes.length; at++) {
      const node = nodes[at]!
      if ('children' in node) visit(node.children)
      if (!isBreak(node)) {
        line += lineFeedsIn(c, node)
        continue
      }
      line++
      const opens = (opensOn(c, starts, line, firstLine) || laterDivFence(starts, line, nodes[at + 1]) ||
        interruptsAsLine(c, starts, line, nodes, at + 1)) && hasOpenerShape(nodes, at + 1)
      if (opens && !isPending(c, nodes[at + 1])) escapeLineStart(c, nodes, at + 1, e)
      nested(nodes[at + 1])
    }
  }
  visit(top)
}

/**
 * Whether the parse starts a block on `line` of a paragraph whose first line is `first`. A paragraph there opens nothing
 * where its container holds the first line too: the block above it ended. In a container that starts later it is a
 * line of that container. A line led by a bracket there is no potential opener (C2-W-088): the blocks that start with
 * one are the definitions, and inside a container those are text (C2-B-081).
 */
function opensOn(c: Check, starts: Starts, line: number, first: number): boolean {
  if (starts.columns.has(line)) return true
  const start = starts.containers.get(line)
  if (start === undefined) return false
  // Every later colon fence takes its escape in this round, so a line below the first div is a line of that div.
  const belowDiv = starts.firstDiv > first && line > starts.firstDiv
  if (start.container <= first && !belowDiv) return false
  const written = c.w.lines[line] ?? ''
  return written[columnOffset(written, start.column)] !== BRACKET_OPEN
}

/**
 * C2-W-092: a line of a line block has no opener of its own; it is one only where it would interrupt the paragraph
 * the tree holds, as a fence run or a table row does, and a list marker at the top level does not.
 */
function interruptsAsLine(c: Check, starts: Starts, line: number, nodes: readonly Node[], from: number): boolean {
  return starts.lineBlockLines.has(line) && hasOpenerShape(nodes, from) && interruptsParagraph(c, nodes, from)
}

/**
 * A colon fence line at or below the first div of the parse is escaped in the same round as the div's opener, so the
 * reported openers alone keep the fence pair text (carve#7936, as carve-rs does).
 */
function laterDivFence(starts: Starts, line: number, node: Node | undefined): boolean {
  return line >= starts.firstDiv && node?.type === 'text' && node.value.startsWith(DIV_FENCE)
}

/** Whether the paragraph `e` reads back where it is all that a list item holds. */
function readsBackInItem(c: Check, e: ParagraphNode): boolean {
  const lines = writeInlines(c.w, e.children, c.flags).replaceAll('\n', '\n  ')
  const [list, ...behind] = parseChunk(c.w, `- ${lines}\n`).children
  if (behind.length > 0 || list?.type !== 'list') return false
  const [block, ...others] = list.children.flatMap((item) => childNodes(item))
  const expected: ParagraphNode = { type: 'paragraph', children: e.children }
  if (e.role !== undefined) expected.role = e.role
  return list.children.length === 1 && others.length === 0 && block !== undefined && writerEqual(c.w, expected, block)
}

/** Whether the parse starts a block on `line`. */
function startsBlock(starts: Starts, line: number): boolean {
  return starts.columns.has(line) || starts.containers.has(line)
}

/** The text of the paragraph `block` where it is one CR alone. */
function loneCr(block: Node | undefined): Node | undefined {
  if (block === undefined || !isBlankCrParagraph(block)) return undefined
  const [text, ...behind] = childNodes(block)
  return behind.length === 0 ? text : undefined
}

/** Adds the lone CRs behind the markers of `list` to `markers`, and the other first paragraphs below a first one to `joined`. */
function noteItems(list: Node, markers: Set<Node>, joined: Set<Node>): void {
  const firsts = childNodes(list).map((item) => childNodes(item)[0])
  const isJoined = loneCr(firsts[0]) !== undefined
  for (const first of firsts) {
    const text = loneCr(first)
    if (text !== undefined) markers.add(text)
    else if (isJoined && first?.type === 'paragraph') joined.add(first)
  }
}

/**
 * C2-W-016, C2-W-124: the first paragraphs of the items in each list of `group` whose first marker stands in front of a CR alone.
 * The line ending takes the CR, and a marker without content opens no list, so the markers below read as text of its paragraph.
 * None where the group loses a CR elsewhere: the lines of that text are compared as usual.
 */
function belowLostMarkers(group: readonly Node[]): ReadonlySet<Node> {
  const found = new Set<Node>()
  const markers = new Set<Node>()
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isInlineParent(node)) continue
    if (node.type === 'list') noteItems(node, markers, found)
    pushAll(pending, childNodes(node))
  }
  return found.size > 0 && lineEndCrs(group, new Set()).every((text) => markers.has(text)) ? found : new Set()
}

/**
 * After a block read back as another block, the blocks behind it are not compared one by one.
 * This finds the other lines of the group that opened a block, by the lines at which the parse
 * `parsed` has one, so that one round escapes all of them (C2-W-092). `offset` is the line of
 * the parse at which the group starts.
 */
export function escapeOpeners(c: Check, parsed: DocumentNode, offset: number): void {
  if (!c.misaligned) return
  const starts: Starts = {
    paragraphs: new Set(), columns: new Map(), containers: new Map(), firstDiv: Infinity, lineBlockLines: new Set(),
  }
  readStarts(parsed, offset, starts)
  const joined = hasLineEndCrs(c.w) ? belowLostMarkers(c.group ?? []) : null
  for (const [node, place] of c.w.starts) {
    // Its marker reads as text too, so a paragraph that reads back in its item has no opener for a backslash to hide.
    if (joined?.has(node) === true && !startsBlock(starts, Math.floor(place / PLACE_COLUMNS)) && readsBackInItem(c, node)) continue
    escapeOpenerLines(c, node, place, starts)
  }
}
