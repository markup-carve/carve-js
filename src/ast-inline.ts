// The inline nodes of the public tree (spec/0.2/ast.md), built straight from the events of the inline pass.
import { type JoinedText, piecesOf, type TextPiece } from './joined-text.ts'
import { type VirtualLines } from './plus-lines.ts'
import {
  type AbbreviationNode, type Attrs, type DeleteNode, type EmphasisNode, type HighlightNode, type ImageNode, type IncludeNode, type Inline,
  type InlineFootnoteNode, type InsertNode, type LinkNode, type Node, type SpanNode, type StrikeNode, type StrongNode, type SubscriptNode,
  type SuperscriptNode, type TextNode, type UnderlineNode, type DocumentNode,
} from './ast.ts'
import { CR, LF } from './chars.ts'
import { type Attributes, attributeSink, cellKeySource, emptyAttributes, foldLabel } from './ast-attributes.ts'
import { emptyMemo, readAttributeBlock, unescape } from './attributes.ts'
import { ENTER, EventCursor, SPAN } from './events.ts'
import {
  ATTRIBUTE_BLOCK, AUTOLINK, BRACKET_SPAN, CODE_SPAN, DELETE, DESTINATION, EDITORIAL, EMPHASIS, ESCAPE, FLAG_ATOM,
  FLAG_BRACED, FLAG_COLLAPSED, FLAG_DISPLAY, FLAG_EMAIL, FLAG_REFERENCE, FLAG_SHORTCUT, FOOTNOTE_REF, HARD_BREAK, HIGHLIGHT,
  IMAGE, INLINE_COMMENT,
  INLINE_EXTENSION, INLINE_FOOTNOTE, INSERT, isInlineContainer, LABEL, LINK, LITERAL, MATH, MENTION, NBSP, RAW_INLINE, SNIPPET_USE_INLINE,
  SMART, SOFT_BREAK, STRIKE, STRONG, SUBSCRIPT, SUPERSCRIPT, SYMBOL, TAG, TITLE, UNDERLINE, XREF,
} from './inline-kinds.ts'
import { isPlainText, scanInline } from './inline-scan.ts'
import { type InlineState } from './inline-state.ts'
import { SMART_GLYPHS, SMART_KIND_NAMES, SMART_SOURCES } from './inline-tables.ts'
import { type ParseNote } from './parse-findings.ts'
import { isSpaceOrTab } from './source.ts'
import type { BlockNode } from './tree.ts'

/**
 * One open inline node while its events are read. `value` is the text of a node without children
 * and the alt source of an image. `key` is the folded label of a reference (C2-I-079), and `aux` of a
 * reference is the offset behind its label.
 */
export interface InlineFrame {
  kind: number
  start: number
  end: number
  flags: number
  aux: number
  children: Inline[] | null
  value: string
  /** Set once a span of the source has gone into `value`; each further span joins it behind a line feed. */
  spanned: boolean
  destination: string | null
  title: string | null
  key: string | null
  attributes: Attributes | null
  /** C2-B-224: in a cell, the code spans inside the frame, as pairs of offsets; null where none closed. */
  raw: number[] | null
}

/** What the source-layout record reads beside the tree (C2-A-003). Filled only on request. */
export interface LayoutTrace {
  blocks: Map<Node, BlockNode>
  inlines: Map<Node, InlineFrame>
  /** Lint reads the tree without exposing it, so inert table nodes can share storage. */
  compactTables?: boolean
  /** Lint reads the authored tree here: the claims then change it in place. */
  beforeClaims?: (document: DocumentNode) => void
  /** C2-L-020: per text node of a cell, pairs of the offset in its value and the source offset at which a fragment starts. */
  breaks: Map<Node, number[]>
  /** The source pieces of each text node of a cell that a continuation row joined. */
  joined: JoinedText
  /** C2-L-025, C2-L-052: the lines effective plus forms read behind a virtual prefix. */
  virtualLines?: VirtualLines
  /** C2-B-234: offsets of the comments that would, as text, end the heading, caption or term that holds them. */
  labelEnds: ReadonlySet<number>
}

/** What a tree build needs besides the nodes: the source, and whether positions are wanted. */
export interface TreeContext {
  src: string
  positions: boolean
  /** The state the inline pass of each content runs in. */
  inline: InlineState
  /** C2-I-098: the expansion of each defined term. The first definition of a term wins (C2-B-085). */
  abbreviations: ReadonlyMap<string, string>
  /** C2-I-098: bytes left for copied expansions in this parse. */
  abbreviationBytesLeft: number
  /** The UTF-8 cost of each term's expansion, computed once even when it has many uses. */
  abbreviationCosts: Map<string, number>
  /** Imported terms, in source order, when the hub must reconcile its final source length. */
  importedAbbreviations?: Map<AbbreviationNode, string>
  /** C2-I-100: the `[start, end)` ranges of each text node's value that are atoms, where no term matches. */
  atoms: Map<TextNode, number[]>
  /** The lines from the first attribute line of each block that took attribute lines to its own markup (C2-A-148). */
  markup: Map<Node, number>
  /**
   * Set when an inline node is built that resolution reads: one with an id, a reference, a note or
   * a cross-reference. A leaf asks it after its content is built.
   */
  resolvable: boolean
  /** The leaves whose inline content holds such a node. Resolution walks into no other leaf. */
  resolvableLeaves: Set<Node>
  trace: LayoutTrace | null
  sourceNames: Map<Node, string> | null
  /** The findings of the parse channel, noted with their nodes while the tree is built (parse-findings.ts). */
  notes: ParseNote[]
  /** The source range of each footnote definition, which a duplicate reports the lines of (C2-B-085). */
  footnoteBlocks: Map<Node, BlockNode>
  /** The include nodes in the order they are built, which is the order of the tree (C2-N-018). */
  includes: IncludeNode[]
  /** Set when a snippet definition or use is built, so a tree without one skips the snippet stages. */
  snippets: boolean
  /** Set when a snippet use is built, so a tree without one skips the expansion. */
  snippetUses: boolean
}

// How the breaks of a content are read. C2-A-068: every line end of a hard-break block is a hard break.
export const FLOW_PLAIN = 0
export const FLOW_HARD_BREAKS = 1
export const FLOW_CELL = 2

const FLOW_KIND_MASK = 3
/** The content was joined from pieces of several lines, so its nodes have no position (C2-A-158). */
export const FLOW_UNPLACED = 4

/**
 * Records the source range of a node. The six integers of C2-A-140 are filled in by
 * `finishPositions`, which reads the two string offsets stored here.
 */
export function place<N extends Node>(ctx: TreeContext, node: N, start: number, end: number): N {
  if (ctx.positions) node.pos = { startLine: 0, endLine: 0, startColumn: 0, endColumn: 0, startOffset: start, endOffset: end }
  return node
}

/** C2-A-032, C2-A-037: the attribute blocks of a node as `attrs` and `lang`. */
export function setAttributes(node: Node, attributes: Attributes | null): void {
  if (attributes === null) return
  const attrs: Attrs = {}
  if (attributes.id !== null) attrs.id = attributes.id
  if (attributes.classes.length > 0) attrs.classes = attributes.classes
  if (attributes.keyValues.length > 0) attrs.keyValues = attributes.keyValues
  if (attrs.id !== undefined || attrs.classes !== undefined || attrs.keyValues !== undefined) node.attrs = attrs
  if (attributes.lang !== null) node.lang = attributes.lang
}

/** C2-A-074: the text of a comment without the one space behind its opener and, for the braced form, before its closer. */
export function commentValue(text: string, braced: boolean): string {
  let value = text.startsWith(' ') ? text.slice(1) : text
  if (!braced) {
    let end = value.length
    while (end > 0 && (value[end - 1] === ' ' || value[end - 1] === '\t')) end--
    return value.slice(0, end)
  }
  if (value.endsWith(' ')) value = value.slice(0, -1)
  return value
}

function referenceForm(node: InlineFrame): 'collapsed' | 'full' | 'shortcut' {
  if ((node.flags & FLAG_SHORTCUT) !== 0) return 'shortcut'
  return (node.flags & FLAG_COLLAPSED) !== 0 ? 'collapsed' : 'full'
}

/** C2-I-074: the alt text is the bracket content as written, less each backslash before ASCII punctuation. */
function altText(value: string): string {
  return value.replace(/\\([!-/:-@[-`{-~])/gu, '$1')
}

/** C2-A-105, C2-A-107: an image, its target direct or by reference. */
function imageNode(node: InlineFrame): ImageNode {
  const alt = altText(node.value)
  if ((node.flags & FLAG_REFERENCE) !== 0) {
    return { type: 'image', key: node.key ?? '', namespace: 'link', refForm: referenceForm(node), alt }
  }
  const out: ImageNode = { type: 'image', src: node.destination ?? '' }
  if (node.title !== null) out.tooltip = node.title
  out.alt = alt
  return out
}

/** C2-A-105, C2-A-107: a link, its target direct or by reference. */
function linkNode(node: InlineFrame, children: Inline[]): LinkNode {
  if ((node.flags & FLAG_REFERENCE) !== 0) {
    return { type: 'link', key: node.key ?? '', namespace: 'link', refForm: referenceForm(node), children }
  }
  const href = node.destination ?? ''
  return node.title === null ? { type: 'link', href, children } : { type: 'link', href, tooltip: node.title, children }
}

type LeafBuilder = (ctx: TreeContext, node: InlineFrame) => Inline

const LEAVES = new Map<number, LeafBuilder>([
  [CODE_SPAN, (_ctx, node) => ({ type: 'code', value: node.value })],
  [LITERAL, (_ctx, node) => ({ type: 'literal_inline', value: node.value })],
  [EDITORIAL, (_ctx, node) => ({ type: 'critic_comment', value: node.value })],
  [TAG, (_ctx, node) => ({ type: 'tag', name: node.value })],
  [SYMBOL, (_ctx, node) => ({ type: 'symbol', name: node.value })],
  [NBSP, () => ({ type: 'non_breaking_space' })],
  [HARD_BREAK, () => ({ type: 'hard_break' })],
  [MATH, (_ctx, node) => ({ type: 'math', display: (node.flags & FLAG_DISPLAY) !== 0, value: node.value })],
  [RAW_INLINE, (ctx, node) => ({
    type: 'raw_inline', format: ctx.src.slice(node.aux, ctx.src.indexOf('}', node.aux)), value: node.value,
  })],
  [INLINE_COMMENT, (_ctx, node) => {
    const braced = (node.flags & FLAG_BRACED) !== 0
    return { type: 'comment', form: braced ? 'braced' : 'line', value: commentValue(node.value, braced) }
  }],
  // C2-H-079: the destination of an email autolink is `mailto:` and the address; its text is the address.
  [AUTOLINK, (_ctx, node) => {
    const body = node.value
    return (node.flags & FLAG_EMAIL) !== 0 ? { type: 'autolink', href: `mailto:${body}`, text: body } : { type: 'autolink', href: body }
  }],
  [XREF, (_ctx, node) => ({ type: 'xref', key: node.value, namespace: 'heading' })],
  [MENTION, (_ctx, node) => ({ type: 'mention', target: node.value, kind: 'user' })],
  [SNIPPET_USE_INLINE, (ctx, node) => {
    ctx.snippets = true
    ctx.snippetUses = true
    return { type: 'snippet_use', name: node.value, mode: 'inline' }
  }],
  [FOOTNOTE_REF, (_ctx, node) => ({ type: 'footnote_ref', key: foldLabel(node.value), namespace: 'footnote' })],
  // C2-A-098: the source of the kind, which for an arrow is its canonical spelling whatever run was typed.
  [SMART, (ctx, node) => ({
    type: 'smart_punctuation', kind: SMART_KIND_NAMES[node.aux]!, glyph: SMART_GLYPHS[node.aux]!,
    source: SMART_SOURCES[node.aux] ?? ctx.src.slice(node.start, node.end),
  })],
  [IMAGE, (_ctx, node) => imageNode(node)],
])

type PlainParent =
  | EmphasisNode | StrongNode | UnderlineNode | StrikeNode | HighlightNode | SuperscriptNode | SubscriptNode | InsertNode
  | DeleteNode | SpanNode | InlineFootnoteNode

const PLAIN_PARENTS = new Map<number, PlainParent['type']>([
  [EMPHASIS, 'emphasis'], [STRONG, 'strong'], [UNDERLINE, 'underline'], [STRIKE, 'strike'], [HIGHLIGHT, 'highlight'],
  [SUPERSCRIPT, 'superscript'], [SUBSCRIPT, 'subscript'], [INSERT, 'insert'], [DELETE, 'delete'], [BRACKET_SPAN, 'span'],
  [INLINE_FOOTNOTE, 'inline_footnote'],
])

/** A node with inline children: its type is the name of its kind, with the fields of a link and of an extension. */
function parentNode(ctx: TreeContext, node: InlineFrame, children: Inline[]): Inline {
  if (node.kind === LINK) return linkNode(node, children)
  if (node.kind === INLINE_EXTENSION) return { type: 'inline_extension', name: ctx.src.slice(node.start + 1, node.aux), children }
  return { type: PLAIN_PARENTS.get(node.kind)!, children }
}

/** Adds text to `list`: adjacent runs are one text node (C2-A-040). A joined node has no position (C2-A-158). */
export function addText(ctx: TreeContext, list: Inline[], value: string, start: number, end: number): void {
  const last = list.length > 0 ? list[list.length - 1]! : null
  if (last !== null && last.type === 'text') {
    last.value += value
    delete last.pos
    return
  }
  const node: TextNode = { type: 'text', value }
  list.push(start < 0 ? node : place(ctx, node, start, end))
}

/**
 * Adds a run of the inline pass to `list`. A run behind a text node of the pass extends it; behind
 * text with no place in the source (`start` -1, as the space of a cell break), the node has none.
 */
function addRun(ctx: TreeContext, list: Inline[], value: string, start: number, end: number): void {
  const last = list.length > 0 ? list[list.length - 1]! : null
  if (last === null || last.type !== 'text') return addText(ctx, list, value, start, end)
  last.value += value
  if (start < 0) delete last.pos
  else if (last.pos !== undefined) last.pos.endOffset = end
}

/** The source pieces of the text that joins `before`, one space and `next`. Those of `before` are extended in place. */
function joinedPieces(trace: LayoutTrace, before: Inline | undefined, next: Inline | undefined): TextPiece[] {
  const text = before?.type === 'text' ? before : null
  const pieces = text === null ? [] : piecesOf(trace.joined, text)
  if (next?.type !== 'text') return pieces
  const from = (text?.value.length ?? 0) + 1
  for (const piece of piecesOf(trace.joined, next)) pieces.push({ ...piece, at: piece.at + from })
  return pieces
}

/** Notes where the fragment that starts with `nodes` stands in the source: its first node has it at offset 0. */
function startFragment(ctx: TreeContext, list: Inline[], nodes: Inline[], fragment: number): void {
  const start = nodes[0]
  if (start !== undefined) ctx.trace?.breaks.set(start, [0, fragment])
  for (const node of nodes) list.push(node)
}

/**
 * C2-B-184, C2-A-094: appends the nodes of the next fragment of a cell, which starts at the source
 * offset `fragment`, behind one space of text. C2-L-020: the text node that holds the space records it.
 * Behind a hard break there is no space, and the first node of the fragment records its start.
 */
export function joinFragment(ctx: TreeContext, list: Inline[], nodes: Inline[], fragment: number): void {
  const before = list[list.length - 1]
  if (before?.type === 'hard_break') return startFragment(ctx, list, nodes, fragment)
  const pieces = ctx.trace === null ? [] : joinedPieces(ctx.trace, before, nodes[0])
  addText(ctx, list, ' ', -1, -1)
  const text = list[list.length - 1]!
  if (ctx.trace !== null && text.type === 'text') {
    const breaks = ctx.trace.breaks.get(text)
    if (breaks === undefined) ctx.trace.breaks.set(text, [text.value.length, fragment])
    else breaks.push(text.value.length, fragment)
    ctx.trace.joined.set(text, pieces)
  }
  const first = nodes[0]
  if (first?.type === 'text' && text.type === 'text') {
    text.value += first.value
    nodes = nodes.slice(1)
  }
  for (const node of nodes) list.push(node)
}

function addBreak(ctx: TreeContext, list: Inline[], node: InlineFrame, flow: number): void {
  const kind = flow & FLOW_KIND_MASK
  const out: Inline = kind === FLOW_HARD_BREAKS ? { type: 'hard_break' } : { type: 'soft_break' }
  if ((flow & FLOW_UNPLACED) !== 0) return void list.push(out)
  // C2-A-151: the spaces that a line comment before the break owns are not the break's.
  const last = list.length > 0 ? list[list.length - 1]! : null
  const start = last?.type === 'comment' && last.pos !== undefined ? Math.max(node.start, last.pos.endOffset) : node.start
  list.push(place(ctx, out, start, node.end))
}

/**
 * C2-A-151: a line comment ends behind the spaces and tabs that end its line or its content, such as that of a leaf
 * extension or of a title.
 */
function lineCommentEnd(src: string, spans: number[], node: InlineFrame): number {
  if ((node.flags & FLAG_BRACED) !== 0) return node.end
  let end = node.end
  while (end < src.length && isSpaceOrTab(src.charCodeAt(end))) end++
  // A cell's padding is the cell's (C2-A-149) and stands outside its content.
  if (end === src.length || src.charCodeAt(end) === LF || src.charCodeAt(end) === CR) return end
  return end === spans[firstPieceAfter(spans, node.start) + 1] ? end : node.end
}

/** True for a node that resolution reads: it carries an id, or it is a reference, a note or a cross-reference. */
function isResolvable(node: InlineFrame): boolean {
  if (node.attributes !== null && node.attributes.id !== null) return true
  // An inline claim can introduce a reference even when its source contains none.
  return node.kind === INLINE_EXTENSION || node.kind === XREF || node.kind === FOOTNOTE_REF ||
    node.kind === INLINE_FOOTNOTE || (node.flags & FLAG_REFERENCE) !== 0
}

/** Adds the public node of the closed frame `node` to `list`. */
function addNode(ctx: TreeContext, spans: number[], list: Inline[], node: InlineFrame, flow: number): void {
  if (node.kind === SOFT_BREAK) return addBreak(ctx, list, node, flow)
  if (!ctx.resolvable && isResolvable(node)) ctx.resolvable = true
  const out = node.children !== null ? parentNode(ctx, node, node.children) : LEAVES.get(node.kind)!(ctx, node)
  setAttributes(out, node.attributes)
  if (ctx.trace !== null) ctx.trace.inlines.set(out, node)
  const end = node.kind === INLINE_COMMENT ? lineCommentEnd(ctx.src, spans, node) : node.end
  list.push(isPlaced(spans, flow, node.start, node.end) ? place(ctx, out, node.start, end) : out)
}

/** C2-B-224: a code span of a cell keeps `\\|` as two characters in the key of each frame around it. */
function noteCodeSpan(src: string, node: InlineFrame, open: readonly InlineFrame[]): void {
  const kind = node.kind
  if (kind !== CODE_SPAN && kind !== LITERAL && kind !== MATH && kind !== RAW_INLINE) return
  const end = codeSpanEnd(src, node.start, node.end)
  for (const frame of open) (frame.raw ??= []).push(node.start, end)
}

/** The end of the backtick run that closes the code span at `start`; an attribute block after it is not raw. */
function codeSpanEnd(src: string, start: number, end: number): number {
  let open = src.indexOf('`', start)
  const run = open
  while (src[open] === '`') open++
  const size = open - run
  for (let at = src.indexOf('`', open); at >= 0 && at < end; at = src.indexOf('`', at)) {
    let close = at
    while (src[close] === '`') close++
    if (close - at === size) return close
    at = close
  }
  return end
}

function isPart(kind: number): boolean {
  return kind === ATTRIBUTE_BLOCK || kind === DESTINATION || kind === TITLE || kind === LABEL
}

/** C2-B-224: `contentSource` of a cell, each escaped pipe a literal pipe outside the code spans `raw`. */
function cellContentSource(src: string, spans: number[], start: number, end: number, raw: readonly number[] | null): string {
  const lines: string[] = []
  for (let at = firstPieceAfter(spans, start); at < spans.length && spans[at]! < end; at += 2) {
    const from = Math.max(start, spans[at]!)
    const to = Math.min(end, spans[at + 1]!)
    if (from < to) lines.push(cellKeySource(src, from, to, raw))
  }
  return lines.join('\n')
}

/** The source of `[start, end)` without the prefixes of the lines it crosses: its parts inside `spans`, joined by line feeds. */
export function contentSource(src: string, spans: number[], start: number, end: number): string {
  const lines: string[] = []
  for (let at = firstPieceAfter(spans, start); at < spans.length && spans[at]! < end; at += 2) {
    const from = Math.max(start, spans[at]!)
    const to = Math.min(end, spans[at + 1]!)
    if (from < to) lines.push(src.slice(from, to))
  }
  return lines.join('\n')
}

/** C2-I-067: a backslash before a parenthesis or a backslash is dropped; most destinations hold none. */
function destinationValue(value: string, cell: boolean): string {
  if (!value.includes('\\')) return value
  const decoded = value.replaceAll(/\\([()\\])/g, '$1')
  return cell ? decoded.replaceAll('\\|', '|') : decoded
}

/** Closes a part of `host`: it goes into a field of the host. */
function closePart(ctx: TreeContext, spans: number[], node: InlineFrame, host: InlineFrame): void {
  const value = node.value
  if (node.kind === LABEL) host.aux = node.end
  if (node.kind === ATTRIBUTE_BLOCK) {
    host.attributes ??= emptyAttributes()
    readAttributeBlock(ctx.src, node.start, node.end, emptyMemo(), attributeSink(host.attributes, host.kind === BRACKET_SPAN))
  } else if (node.kind === DESTINATION) {
    host.destination = destinationValue(value, ctx.inline.cell)
  } else if (node.kind === TITLE) {
    host.title = unescape(value, 0, value.length)
  } else if ((host.flags & (FLAG_COLLAPSED | FLAG_SHORTCUT)) !== 0) {
    // C2-I-072: the label of a collapsed reference is the source of its own text.
    const start = host.start + (host.kind === IMAGE ? 2 : 1)
    host.key = foldLabel(ctx.inline.cell
      ? cellContentSource(ctx.src, spans, start, node.start - 1, host.kind === IMAGE ? null : host.raw)
      : contentSource(ctx.src, spans, start, node.start - 1))
  } else {
    host.key = foldLabel(ctx.inline.cell ? value.replaceAll('\\|', '|') : value)
  }
}

function openFrame(kind: number, start: number, flags: number, aux: number): InlineFrame {
  return {
    kind, start, end: start, flags, aux, children: isInlineContainer(kind) ? [] : null,
    value: '', spanned: false, destination: null, title: null, key: null, attributes: null, raw: null,
  }
}

/** The index in `spans`, in source order, of the first piece that ends after `start`, so a part reads only its own lines. */
function firstPieceAfter(spans: number[], start: number): number {
  let low = 0
  let high = spans.length >> 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (spans[middle * 2 + 1]! <= start) low = middle + 1
    else high = middle
  }
  return low * 2
}

/** True when `[start, end)` lies in one piece of `spans`, which are in source order: a binary search, as a cell may have many. */
function inPiece(spans: number[], start: number, end: number): boolean {
  let low = 0
  let high = (spans.length >> 1) - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (spans[middle * 2]! <= start) low = middle
    else high = middle - 1
  }
  return spans.length >= 2 && start >= spans[low * 2]! && end <= spans[low * 2 + 1]!
}

/** C2-A-158: in a content joined from pieces, only a node that takes its characters from one piece has a place. */
function isPlaced(spans: number[], flow: number, start: number, end: number): boolean {
  return (flow & FLOW_UNPLACED) === 0 || inPiece(spans, start, end)
}

/** The start of a run of text in `flow`, or -1 where the run has no place in the source. */
function runStart(spans: number[], flow: number, start: number, end: number): number {
  return isPlaced(spans, flow, start, end) ? start : -1
}

/** Closes the frame `node` at `end` into `list`, the children of its parent `host` or the root. */
function closeFrame(ctx: TreeContext, spans: number[], node: InlineFrame, host: InlineFrame | null, list: Inline[], flow: number): void {
  // C2-A-041: an escape is no node. Its character is text.
  if (node.kind === ESCAPE) addRun(ctx, list, node.value, runStart(spans, flow, node.start, node.end), node.end)
  else if (isPart(node.kind)) closePart(ctx, spans, node, host!)
  else addNode(ctx, spans, list, node, flow)
}

/** Records that `ranges`, shifted by `shift`, of the value of `node` are atoms. */
function markAtoms(ctx: TreeContext, node: TextNode, ranges: number[], shift: number): void {
  let own = ctx.atoms.get(node)
  if (own === undefined) ctx.atoms.set(node, own = [])
  for (const at of ranges) own.push(at + shift)
}

/** Adds the source `[start, end)` to the open leaf `top`, or as a run of text to the list it belongs to. */
function addSpan(
  ctx: TreeContext, spans: number[], root: Inline[], top: InlineFrame | null, start: number, end: number, flow: number,
  flags: number,
): void {
  const text = ctx.src.slice(start, end)
  const list = top === null ? root : top.children
  if (list !== null) {
    addRun(ctx, list, text, runStart(spans, flow, start, end), end)
    if ((flags & FLAG_ATOM) !== 0 && text.length > 0) {
      const node = list[list.length - 1] as TextNode
      markAtoms(ctx, node, [node.value.length - text.length, node.value.length], 0)
    }
    return
  }
  const leaf = top!
  leaf.value = leaf.spanned ? `${leaf.value}\n${text}` : text
  leaf.spanned = true
}

/** Builds the public nodes of one content from the events of its inline pass. */
function buildFromEvents(ctx: TreeContext, spans: number[], flow: number): Inline[] {
  const { events, eventLength } = ctx.inline
  const root: Inline[] = []
  const open: InlineFrame[] = []
  let top: InlineFrame | null = null
  for (const event = new EventCursor(events, eventLength); event.more(); event.next()) {
    const type = event.type()
    if (type === ENTER) {
      top = openFrame(event.kind(), event.start(), event.flags(), event.aux())
      open.push(top)
    } else if (type === SPAN) {
      addSpan(ctx, spans, root, top, event.start(), event.end(), flow, event.flags())
    } else {
      const node = open.pop()!
      node.end = event.end()
      top = open.length > 0 ? open[open.length - 1]! : null
      closeFrame(ctx, spans, node, top, top === null ? root : top.children!, flow)
      if (ctx.inline.cell) noteCodeSpan(ctx.src, node, open)
    }
  }
  return root
}

/**
 * C2-I-001: the public nodes of the content `spans[from..to)`. `lineComments` is false where `%%`
 * is text (C2-B-130, C2-B-135).
 */
export function contentNodes(ctx: TreeContext, spans: number[], from: number, to: number, lineComments: boolean, flow: number): Inline[] {
  // One line of plain text is one text node, with no pass over it.
  if (to - from === 2 && isPlainText(ctx.src, spans[from]!, spans[from + 1]!)) {
    const list: Inline[] = []
    addText(ctx, list, ctx.src.slice(spans[from], spans[from + 1]), spans[from]!, spans[from + 1]!)
    return list
  }
  scanInline(ctx.inline, ctx.src, spans, from, to, lineComments, (flow & FLOW_KIND_MASK) === FLOW_CELL)
  return buildFromEvents(ctx, spans, flow)
}

/**
 * The inline content of a leaf whose lines are `spans`. `ctx.resolvable` tells afterwards whether
 * it holds a node that resolution reads; `noteLeaf` notes the leaf then.
 */
export function leafInlines(ctx: TreeContext, spans: number[], flow: number): Inline[] {
  ctx.resolvable = false
  return contentNodes(ctx, spans, 0, spans.length, true, flow)
}

/** C2-B-130, C2-B-135: line `at` of a line block is a content of its own, and `%%` is text in it. */
export function lineInlines(ctx: TreeContext, spans: number[], at: number): Inline[] {
  ctx.resolvable = false
  return contentNodes(ctx, spans, at, at + 2, false, FLOW_PLAIN)
}

/** Notes `leaf` when the content just built for it holds a node that resolution reads. */
export function noteLeaf<N extends Node>(ctx: TreeContext, leaf: N): N {
  if (ctx.resolvable) ctx.resolvableLeaves.add(leaf)
  return leaf
}
