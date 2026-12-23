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
  /** Where the last heading, caption or term starts, at its marker, and where it ends. */
  markerStart: number
  markerEnd: number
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
      tableEnd: 0, markerStart: 0, markerEnd: 0 }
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
    scan.markerStart = scan.contentStart
    scan.markerEnd = scan.contentEnd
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
  if (isOutside(scan, source, start, lineStart, split)) return false
  const { content } = scan
  if (content !== null && !split && scan.contentStart <= start && start < scan.contentEnd) {
    scan.scan ??= new LabelScan(contentLines(scan, content, context, line))
    return scan.scan.interrupts(start, end)
  }
  // Content without a node of its own, or one part of a split cell: only what stands on the line.
  const nodes = scan.closed.get(line) ?? []
  const from = split ? partStart(source, lineStart, start, nodes) : lineStart
  const definitions = shortcutKeys(nodes.map((placed) => placed.node))
  return new LabelScan({ source, spans: [from, end], cell: split, definitions }).interrupts(start, end)
}

/** Whether the comment at `start` is no part of the content on its line, or would be none as text. */
function isOutside(scan: CommentScan, source: string, start: number, lineStart: number, split: boolean): boolean {
  // A comment behind the last cell of a row is no part of that cell.
  if (!split && scan.contentEnd > lineStart && start >= scan.contentEnd) return true
  return start < scan.markerEnd && lineStart > scan.markerStart && endsLabel(source, scan.markerStart, lineStart)
}

/** C2-B-234: whether the comment of a comment-only line would, as text, end the heading, caption or term before it. */
function endsLabel(source: string, marker: number, lineStart: number): boolean {
  const before = source.slice(lineStart, source.indexOf('%%', lineStart))
  const behind = source.slice(source.lastIndexOf('\n', marker) + 1, marker)
  // A `>` more than the open quotes have is text.
  return /^[ \t>]*$/.test(before) && before.split('>').length === behind.split('>').length && columnOf(before) <= columnOf(behind)
}

/** The column behind `before`, counted behind the marks of the open quotes. */
function columnOf(before: string): number {
  return before.replace(/^.*> ?/, '').replace(/\t/g, '    ').length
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
