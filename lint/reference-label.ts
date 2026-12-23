// C2-I-077: a line comment that starts inside a reference label. The rule finds the inline content of the comment, so it
// must see the nodes in tree order.
import { childNodes, type Node, titleOf } from '../src/ast.ts'
import { quotedStart } from '../src/lint-source.ts'
import { escaped } from '../src/pair-marks.ts'
import { ancestorTypes } from './block-path.ts'
import { type ContentLines, LabelScan, nextClose } from './label-scan.ts'
import { type LintContext } from './types.ts'

/** The nodes that a bar inside does not end a cell for. */
const CLOSED_NODES: readonly Node['type'][] = ['code', 'math', 'literal_inline', 'raw_inline', 'autolink', 'symbol',
  'link', 'image', 'span', 'inline_extension', 'critic_comment', 'comment', 'xref']
const CLOSED: ReadonlySet<string> = new Set(CLOSED_NODES)

/** A node with its place in the source, in UTF-16 units. */
interface PlacedNode {
  node: Node
  start: number
  end: number
}

/** The nodes that hold inline content of their own; a table cell starts within its line. */
const CONTENT_NODES: readonly Node['type'][] = ['paragraph', 'heading', 'caption', 'definition_term', 'line', 'table_cell', 'cell_paragraph', 'table']
export const LABEL_COMMENT_NODES: readonly Node['type'][] = [...CLOSED_NODES, ...CONTENT_NODES, 'leaf_extension',
  'snippet_definition', 'citation_definition', 'admonition', 'directive', 'div']
const CONTENT: ReadonlySet<string> = new Set(CONTENT_NODES)
/** The nodes whose title is a content, and those whose children are one behind a marker. */
const TITLED: ReadonlySet<string> = new Set<Node['type']>(['admonition', 'directive', 'div'])
const MARKED: ReadonlySet<string> = new Set<Node['type']>(['leaf_extension', 'snippet_definition', 'citation_definition'])

/** The nodes that hold only the lines indented past their marker (C2-B-234). */
const INDENTED: ReadonlySet<string> = new Set<Node['type']>(['heading', 'caption', 'definition_term'])

/**
 * The quote marks, item markers, task boxes and footnote keys that may stand before the marker of a heading, a caption or a
 * term, and the marker. Behind any other prefix, and behind a tab, its column is not known.
 */
const MARKER_PREFIX = /^(?: *(?:>|[-*:](?= )|\w*[.)]|\[[ -=?-~]\]|\[\^[ -=?-Z^-~]*\]:))* *[=#^:]+[ \t]*$/

/** The marker of a heading, a caption or a term. */
interface Marker {
  /** The quotes that are open at the marker. */
  quotes: number
  /** Its column behind the last quote mark. */
  column: number
  /** Whether an item holds the innermost quote; its indent decides too who owns a line. */
  quoteInItem: boolean
}

interface CommentScan {
  /** The numbers of the lines that could hold a finding. */
  candidates: Set<number>
  /** The nodes of the current content seen so far, by the line they end on. */
  closed: Map<number, PlacedNode[]>
  content: Node | null
  contentPath: string
  contentStart: number
  contentEnd: number
  /** The scan of the current content, made for its first comment that hides a `]`. */
  scan: LabelScan | null
  /** Whether the current content is a table cell that continues on another row; such a cell has no position. */
  split: boolean
  tableEnd: number
  /**
   * The last heading, caption or term, where it ends, and its marker: null where the column is not known, undefined until a
   * comment on a later line asks.
   */
  indented: Node | null
  indentedEnd: number
  marker: Marker | null | undefined
}

/** Whether a bar inside the node ends no cell. C2-I-072: a shortcut reference is a pair a label behind it would take. */
function isClosed(node: Node): boolean {
  return CLOSED.has(node.type) && !((node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut')
}

const scans = new WeakMap<LintContext, CommentScan>()

/** Whether a `]` follows a `%%` on the line; its label may open on an earlier line (C2-I-080). */
function mayHoldFinding(line: string): boolean {
  const comment = line.indexOf('%%')
  return comment >= 0 && line.includes(']', comment)
}

function commentScan(context: LintContext): CommentScan {
  let scan = scans.get(context)
  if (scan === undefined) {
    scan = { candidates: new Set(), closed: new Map(), content: null, contentPath: '', contentStart: 0, contentEnd: 0, scan: null, split: false,
      tableEnd: 0, indented: null, indentedEnd: 0, marker: undefined }
    if (context.source.includes('%%') && context.source.includes('[')) {
      for (const line of context.lines) if (mayHoldFinding(line.text)) scan.candidates.add(line.number)
    }
    scans.set(context, scan)
  }
  return scan
}

/**
 * The keys of the shortcut references among `inlines`. The definitions of the document are not read: an incremental lint
 * keeps the findings of a block whose own nodes did not change.
 */
function shortcutKeys(inlines: readonly Node[], keys = new Set<string>()): ReadonlySet<string> {
  for (const node of inlines) {
    if ((node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut' && node.key !== undefined) keys.add(node.key)
    shortcutKeys(childNodes(node), keys)
  }
  return keys
}

/** The inline nodes of a content. */
function inlinesOf(node: Node): readonly Node[] {
  return TITLED.has(node.type) ? titleOf(node) ?? [] : childNodes(node)
}

/** Enters the inline content that `node` holds behind a marker of its own. */
function enterHeld(scan: CommentScan, node: Node, path: string, context: LintContext): void {
  const inlines = inlinesOf(node)
  const start = inlines[0]?.pos?.startOffset
  const end = inlines.at(-1)?.pos?.endOffset
  if (start === undefined || end === undefined) return
  scan.closed.clear()
  scan.scan = null
  scan.content = node
  scan.contentPath = path
  scan.split = false
  scan.contentStart = context.chars[start] ?? 0
  scan.contentEnd = context.chars[end] ?? context.source.length
}

function enterContent(scan: CommentScan, node: Node, path: string, context: LintContext): void {
  scan.closed.clear()
  scan.scan = null
  scan.content = node
  scan.contentPath = path
  scan.split = node.pos === undefined
  if (node.pos === undefined) return
  scan.contentStart = context.chars[node.pos.startOffset] ?? 0
  scan.contentEnd = context.chars[node.pos.endOffset] ?? context.source.length
  if (node.type === 'table') scan.tableEnd = scan.contentEnd
  if (INDENTED.has(node.type)) {
    scan.indented = node
    scan.indentedEnd = scan.contentEnd
    scan.marker = undefined
  }
}

export function commentInLabel(node: Node, path: string, context: LintContext): void {
  const scan = commentScan(context)
  if (scan.candidates.size === 0) return
  if (CONTENT.has(node.type)) return enterContent(scan, node, path, context)
  if (TITLED.has(node.type) || MARKED.has(node.type)) return enterHeld(scan, node, path, context)
  const { pos } = node
  if (pos === undefined || !scan.candidates.has(pos.endLine)) return
  const start = context.chars[pos.startOffset] ?? 0
  const end = context.chars[pos.endOffset] ?? context.source.length
  if (node.type !== 'comment' || node.form !== 'line') {
    const nodes = scan.closed.get(pos.endLine)
    if (nodes === undefined) scan.closed.set(pos.endLine, [{ node, start, end }])
    else nodes.push({ node, start, end })
    return
  }
  if (startsInLabel(scan, context, start, end, pos.startLine)) context.report('comment-in-reference-label', start, end, path)
}

function startsInLabel(scan: CommentScan, context: LintContext, start: number, end: number, line: number): boolean {
  const { source } = context
  // Only a comment that takes the label's closer leaves the label unclosed; `[ %%` had none to take.
  if (nextClose(source.slice(start, end), 0) < 0) return false
  const lineStart = context.lines[line - 1]?.start ?? 0
  const split = scan.split && start < scan.tableEnd
  if (!split && isBehindCell(scan, start, lineStart)) return false
  const ends = endsIndented(scan, context, start, lineStart)
  const { content } = scan
  if (content !== null && !split && scan.contentStart <= start && start < scan.contentEnd) {
    scan.scan ??= new LabelScan(contentLines(scan, content, context, line))
    if (ends !== true) return scan.scan.interrupts(start, end, ends === false)
    scan.scan.skip(start, end)
    return false
  }
  // Content without a node of its own, or one part of a split cell: only what stands on the line.
  const nodes = scan.closed.get(line) ?? []
  const from = split ? partStart(source, lineStart, start, nodes) : lineStart
  const definitions = shortcutKeys(nodes.map((placed) => placed.node))
  return new LabelScan({ source, spans: [from, end], cell: split, definitions }).interrupts(start, end)
}

/** Whether a comment stands behind the last cell of its row; it is no part of that cell. */
function isBehindCell(scan: CommentScan, start: number, lineStart: number): boolean {
  return scan.contentEnd > lineStart && start >= scan.contentEnd
}

/**
 * C2-B-234: whether the comment of a comment-only line would, as text, end the heading, caption or term before it, or
 * undefined where that is not known.
 */
function endsIndented(scan: CommentScan, context: LintContext, start: number, lineStart: number): boolean | undefined {
  const first = scan.indented === null || start >= scan.indentedEnd ? undefined : childNodes(scan.indented)[0]?.pos
  if (first === undefined) return false
  const text = context.chars[first.startOffset] ?? 0
  if (lineStart <= text) return false
  const before = context.source.slice(lineStart, context.source.indexOf('%%', lineStart))
  if (/[^ \t>]/.test(before)) return false
  if (scan.marker === undefined) scan.marker = markerBefore(context.source, text)
  return scan.marker === null || before.includes('\t') ? undefined : endsBlock(scan.marker, before)
}

/** The marker before the text that starts at `text`. */
function markerBefore(source: string, text: number): Marker | null {
  const line = source.lastIndexOf('\n', text - 1) + 1
  const prefix = source.slice(line, text)
  // Behind a `+` the block stands at the column of its host.
  if (!MARKER_PREFIX.test(prefix) || source.slice(source.lastIndexOf('\n', line - 2) + 1, line).trimEnd().endsWith('+')) return null
  let end = prefix.length
  while (end > 0 && ' \t'.includes(prefix.charAt(end - 1))) end--
  while (end > 0 && '=#^:'.includes(prefix.charAt(end - 1))) end--
  const before = prefix.slice(0, end)
  return { quotes: before.split('>').length - 1, column: widthOf(before),
    quoteInItem: /[^ >]/.test(before.slice(0, Math.max(0, before.lastIndexOf('>')))) }
}

/** Whether a line that starts with `before` ends the block of the marker. */
function endsBlock(marker: Marker, before: string): boolean | undefined {
  const marks = before.split('>')
  const extra = marks.length - 1 - marker.quotes
  // Behind the indent of the block a `>` is text. Elsewhere an attached block may stand in a quote of its host.
  const own = extra > 0 ? marks.slice(0, marker.quotes + 1).join('>') : before
  if (extra >= 0 && widthOf(own) > marker.column) return marker.quoteInItem ? undefined : false
  return extra > 0 ? undefined : true
}

/** The width behind the last quote mark and its space. */
function widthOf(before: string): number {
  const quote = before.lastIndexOf('>')
  return quote < 0 ? before.length : Math.max(0, before.length - quote - 2)
}

/** The lines of the current content, which holds the line `line`. */
function contentLines(scan: CommentScan, content: Node, { source, lines, nodeTypes }: LintContext, line: number): ContentLines {
  const { contentStart, contentEnd, contentPath } = scan
  let first = line - 1
  while (first > 0 && (lines[first]?.start ?? 0) > contentStart) first--
  const spans: number[] = []
  let quotes = -1
  for (let index = first; index < lines.length; index++) {
    const text = lines[index]
    if (text === undefined || (index > first && text.start >= contentEnd)) break
    if (index > first && quotes < 0) quotes = ancestorTypes(contentPath, nodeTypes).filter((type) => type === 'block_quote').length
    const start = index === first ? contentStart : Math.min(quotedStart(text, quotes), text.end)
    spans.push(start, Math.max(start, Math.min(text.end, contentEnd)))
  }
  return { source, spans, cell: content.type === 'cell_paragraph' || content.type === 'table_cell',
    definitions: shortcutKeys(inlinesOf(content)) }
}

/** Where the part of a split cell that holds `at` starts: behind the last bar that no closed node holds. */
function partStart(source: string, lineStart: number, at: number, nodes: readonly PlacedNode[]): number {
  // Of nested nodes only the outermost counts. The bars and the nodes are both walked from the end.
  const outer: PlacedNode[] = []
  for (const node of nodes) {
    if (isClosed(node.node) && node.end > (outer.at(-1)?.end ?? 0)) outer.push(node)
  }
  let bar = source.lastIndexOf('|', at - 1)
  while (bar >= lineStart) {
    while ((outer.at(-1)?.start ?? -1) > bar) outer.pop()
    const node = outer.at(-1)
    if (node !== undefined && bar < node.end) bar = source.lastIndexOf('|', node.start)
    else if (escaped(source, bar)) bar = source.lastIndexOf('|', bar - 1)
    else break
  }
  return Math.max(lineStart, bar + 1)
}
