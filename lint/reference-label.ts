// C2-I-077: a line comment that starts inside a reference label. The rule finds the inline content of the comment, so it
// must see the nodes in tree order.
import { childNodes, type Node, titleOf } from '../src/ast.ts'
import { firstAtOrAbove } from '../src/arrays.ts'
import { continuationClosingPipe, rowClosingPipe, separatorPipes } from '../src/lines.ts'
import { quotedStart } from '../src/lint-source.ts'
import { ancestorTypes } from './block-path.ts'
import { type ContentLines, LabelScan, nextClose } from './label-scan.ts'
import { type LintContext } from './types.ts'

/** The inline nodes that can hold or stand before a comment. */
const INLINE_NODES: readonly Node['type'][] = ['code', 'math', 'literal_inline', 'raw_inline', 'autolink', 'symbol',
  'link', 'image', 'span', 'inline_extension', 'critic_comment', 'comment', 'xref']

/** The nodes that hold inline content of their own; a table cell starts within its line. */
const CONTENT_NODES: readonly Node['type'][] = ['paragraph', 'heading', 'caption', 'definition_term', 'line', 'table_cell', 'cell_paragraph', 'table']
export const LABEL_COMMENT_NODES: readonly Node['type'][] = [...INLINE_NODES, ...CONTENT_NODES, 'leaf_extension',
  'snippet_definition', 'citation_definition', 'admonition', 'directive', 'div']
const CONTENT: ReadonlySet<string> = new Set(CONTENT_NODES)
/** The nodes whose title is a content, and those whose children are one behind a marker. */
const TITLED: ReadonlySet<string> = new Set<Node['type']>(['admonition', 'directive', 'div'])
const MARKED: ReadonlySet<string> = new Set<Node['type']>(['leaf_extension', 'snippet_definition', 'citation_definition'])

interface CommentScan {
  /** The numbers of the lines that could hold a finding. */
  candidates: Set<number>
  /** The nodes of the current content seen so far, by the line they end on. */
  seen: Map<number, Node[]>
  content: Node | null
  contentPath: string
  contentStart: number
  contentEnd: number
  /** The scan of the current content, made for its first comment that hides a `]`. */
  scan: LabelScan | null
  /** Whether the current content is a table cell that continues on another row; such a cell has no position. */
  split: boolean
  tableStart: number
  tableEnd: number
  /** The pipes of the rows of split cells, by the number of their line. */
  pipes: Map<number, number[]>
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
    scan = { candidates: new Set(), seen: new Map(), content: null, contentPath: '', contentStart: 0, contentEnd: 0, scan: null, split: false,
      tableStart: 0, tableEnd: 0, pipes: new Map() }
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
  scan.seen.clear()
  scan.scan = null
  scan.content = node
  scan.contentPath = path
  scan.split = false
  scan.contentStart = context.chars[start] ?? 0
  scan.contentEnd = context.chars[end] ?? context.source.length
}

function enterContent(scan: CommentScan, node: Node, path: string, context: LintContext): void {
  scan.seen.clear()
  scan.scan = null
  scan.content = node
  scan.contentPath = path
  scan.split = node.pos === undefined
  if (node.pos === undefined) return
  scan.contentStart = context.chars[node.pos.startOffset] ?? 0
  scan.contentEnd = context.chars[node.pos.endOffset] ?? context.source.length
  if (node.type !== 'table') return
  scan.tableStart = scan.contentStart
  scan.tableEnd = scan.contentEnd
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
    const nodes = scan.seen.get(pos.endLine)
    if (nodes === undefined) scan.seen.set(pos.endLine, [node])
    else nodes.push(node)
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
  const { content } = scan
  if (content !== null && !split && scan.contentStart <= start && start < scan.contentEnd) {
    scan.scan ??= new LabelScan(contentLines(scan, content, context, start, line))
    return interruptsIn(scan.scan, context, start, end)
  }
  // Content without a node of its own, or one part of a split cell: only what stands on the line.
  const nodes = scan.seen.get(line) ?? []
  const from = split ? partStart(scan, context, line, start) : lineStart
  const definitions = shortcutKeys(nodes)
  return new LabelScan({ source, spans: [from, end], cell: split, definitions }).interrupts(start, end)
}

/** C2-B-234: a comment that would, as text, end the heading, caption or term that holds it stands in no label there. */
function interruptsIn(scan: LabelScan, { source, contentLines: lines }: LintContext, start: number, end: number): boolean {
  if (lines?.endsLabel(source.indexOf('%%', start)) !== true) return scan.interrupts(start, end)
  scan.skip(start, end)
  return false
}

/** Whether a comment stands behind the last cell of its row; it is no part of that cell. */
function isBehindCell(scan: CommentScan, start: number, lineStart: number): boolean {
  return scan.contentEnd > lineStart && start >= scan.contentEnd
}

/** The lines of the current content, which holds the comment at `start` on the line `line`. */
function contentLines(scan: CommentScan, content: Node, context: LintContext, start: number, line: number): ContentLines {
  return { source: context.source, spans: context.contentLines?.around(start) ?? sourceSpans(scan, context, line),
    cell: content.type === 'cell_paragraph' || content.type === 'table_cell', definitions: shortcutKeys(inlinesOf(content)) }
}

/** The lines of a content of one line or of a verse line, read from the source. */
function sourceSpans(scan: CommentScan, { lines, nodeTypes }: LintContext, line: number): readonly number[] {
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
  return spans
}

/** Where the part of a split cell that holds `at` starts: behind the last pipe that ends a cell of the row (C2-B-169). */
function partStart(scan: CommentScan, { source, lines }: LintContext, line: number, at: number): number {
  const { start, text } = lines[line - 1] ?? { start: 0, text: '' }
  let pipes = scan.pipes.get(line)
  if (pipes === undefined) {
    pipes = rowPipes(source, Math.max(start, scan.tableStart), start + text.length)
    scan.pipes.set(line, pipes)
  }
  return (pipes[firstAtOrAbove(pipes, at) - 1] ?? start - 1) + 1
}

/** The marker and the separating pipes of the table row or continuation row between `from` and `end`. */
function rowPipes(source: string, from: number, end: number): number[] {
  let marker = from
  while (marker < end && ' \t>'.includes(source.charAt(marker))) marker++
  const closing = Math.max(rowClosingPipe(source, marker, end), continuationClosingPipe(source, marker, end))
  return closing < 0 ? [] : [marker, ...separatorPipes(source, marker + 1, closing + 1)]
}
