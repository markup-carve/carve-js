// C2-I-077: a line comment that starts inside a reference label. The rule reads the whole inline content of the comment
// with its atoms and complete references, so it must see the nodes in tree order.
import { type Node } from '../src/ast.ts'
import { escaped } from '../src/pair-marks.ts'
import { CARET_NODES, CLOSED_NODES, isClosed, LabelScan, type PlacedNode, placedBelow } from './label-scan.ts'
import { nextClose } from './open-brackets.ts'
import { type LintContext } from './types.ts'

/** The nodes that hold inline content of their own; a table cell starts within its line. */
const CONTENT_NODES: readonly Node['type'][] = ['paragraph', 'heading', 'caption', 'definition_term', 'line', 'table_cell', 'cell_paragraph', 'table']
export const LABEL_COMMENT_NODES: readonly Node['type'][] = [...CLOSED_NODES, ...CARET_NODES, ...CONTENT_NODES]
const CONTENT: ReadonlySet<string> = new Set(CONTENT_NODES)

interface CommentScan {
  /** The numbers of the lines that could hold a finding. */
  candidates: Set<number>
  /** The nodes of the current content seen so far, by the line they end on. */
  closed: Map<number, PlacedNode[]>
  content: Node | null
  contentStart: number
  contentEnd: number
  /** The scan of the current content, made for its first comment that hides a `]`. */
  scan: LabelScan | null
  /** Whether the current content is a table cell that continues on another row; such a cell has no position. */
  split: boolean
  tableEnd: number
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
    scan = { candidates: new Set(), closed: new Map(), content: null, contentStart: 0, contentEnd: 0, scan: null, split: false,
      tableEnd: 0 }
    if (context.source.includes('%%') && context.source.includes('[')) {
      for (const line of context.lines) if (mayHoldFinding(line.text)) scan.candidates.add(line.number)
    }
    scans.set(context, scan)
  }
  return scan
}

function enterContent(scan: CommentScan, node: Node, context: LintContext): void {
  scan.closed.clear()
  scan.scan = null
  scan.content = node
  scan.split = node.pos === undefined
  if (node.pos === undefined) return
  scan.contentStart = context.chars[node.pos.startOffset] ?? 0
  scan.contentEnd = context.chars[node.pos.endOffset] ?? context.source.length
  if (node.type === 'table') scan.tableEnd = scan.contentEnd
}

export function commentInLabel(node: Node, path: string, context: LintContext): void {
  const scan = commentScan(context)
  if (scan.candidates.size === 0) return
  if (CONTENT.has(node.type)) return enterContent(scan, node, context)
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
  const { source, chars } = context
  // Only a comment that takes the label's closer leaves the label unclosed; `[ %%` had none to take.
  if (nextClose(source.slice(start, end), 0) < 0) return false
  const lineStart = context.lines[line - 1]?.start ?? 0
  const split = scan.split && start < scan.tableEnd
  // A comment behind the last cell of a row is no part of that cell.
  if (!split && scan.contentEnd > lineStart && start >= scan.contentEnd) return false
  const { content } = scan
  if (content !== null && !split && scan.contentStart <= start && start < scan.contentEnd) {
    scan.scan ??= new LabelScan(source, chars, scan.contentStart, scan.contentEnd,
      () => placedBelow(content, chars, source.length))
    return scan.scan.interrupts(start, end)
  }
  // Content without a node of its own, or one part of a split cell: only what stands on the line.
  const nodes = scan.closed.get(line) ?? []
  const from = split ? partStart(source, lineStart, start, nodes) : lineStart
  const before = nodes.filter((placed) => placed.end <= start)
  return new LabelScan(source, chars, from, end, () => before).interrupts(start, end)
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
