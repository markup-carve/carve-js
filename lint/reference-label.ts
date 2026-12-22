// C2-I-077: a line comment that starts inside a reference label. The rule asks whether the brackets before the comment
// leave a label open, reading the atoms and complete references of the parsed line first.
import { type Node } from '../src/ast.ts'
import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import { escaped } from '../src/pair-marks.ts'
import { codePointBefore, isBoundarySpace, isWordCharacter } from '../src/unicode.ts'
import { type LintContext } from './types.ts'

/** The nodes whose brackets pair with nothing outside them. An open note changes a footnote inside it, so the scan reads both. */
const CLOSED_NODES: readonly Node['type'][] = ['code', 'math', 'literal_inline', 'raw_inline', 'autolink', 'symbol',
  'link', 'image', 'span', 'inline_extension', 'critic_comment', 'comment', 'xref']
/** The nodes that hold inline content of their own; a table cell starts within its line. */
const CONTENT_NODES: readonly Node['type'][] = ['paragraph', 'heading', 'caption', 'definition_term', 'line', 'table_cell', 'cell_paragraph', 'table']
export const LABEL_COMMENT_NODES: readonly Node['type'][] = [...CLOSED_NODES, ...CONTENT_NODES]
const CLOSED: ReadonlySet<string> = new Set(CLOSED_NODES)

interface ClosedNode {
  start: number
  end: number
  type: Node['type']
}

interface LabelScan {
  /** The closed nodes that end on a line, for each line that could hold a finding. */
  closed: Map<number, ClosedNode[]>
  /** The lists of `closed` that the current content filled. */
  filled: ClosedNode[][]
  contentStart: number
  contentEnd: number
  /** Whether the current content is a table cell that continues on another row; such a cell has no position. */
  split: boolean
  tableEnd: number
}

const scans = new WeakMap<LintContext, LabelScan>()

/** Whether a `[`, a `%%` and a `]` follow each other on the line. */
function mayHoldFinding(line: string): boolean {
  const open = line.indexOf('[')
  const comment = open < 0 ? -1 : line.indexOf('%%', open)
  return comment >= 0 && line.includes(']', comment)
}

function labelScan(context: LintContext): LabelScan {
  let scan = scans.get(context)
  if (scan === undefined) {
    scan = { closed: new Map(), filled: [], contentStart: 0, contentEnd: 0, split: false, tableEnd: 0 }
    if (context.source.includes('%%')) {
      for (const line of context.lines) if (mayHoldFinding(line.text)) scan.closed.set(line.number, [])
    }
    scans.set(context, scan)
  }
  return scan
}

/** Moves the scan to the start of `node`, which holds inline content of its own. */
function enterContent(scan: LabelScan, node: Node, context: LintContext): void {
  for (const nodes of scan.filled) nodes.length = 0
  scan.filled.length = 0
  scan.split = node.pos === undefined
  if (node.pos === undefined) return
  scan.contentStart = context.chars[node.pos.startOffset] ?? 0
  scan.contentEnd = context.chars[node.pos.endOffset] ?? context.source.length
  if (node.type === 'table') scan.tableEnd = scan.contentEnd
}

export function commentInLabel(node: Node, path: string, context: LintContext): void {
  const scan = labelScan(context)
  if (scan.closed.size === 0) return
  if (!CLOSED.has(node.type)) return enterContent(scan, node, context)
  const closed = scan.closed.get(node.pos?.endLine ?? 0)
  if (node.pos === undefined || closed === undefined) return
  const start = context.chars[node.pos.startOffset] ?? 0
  const end = context.chars[node.pos.endOffset] ?? context.source.length
  if (node.type !== 'comment' || node.form !== 'line') {
    if (isShortcut(node)) return
    if (closed.length === 0) scan.filled.push(closed)
    closed.push({ start, end, type: node.type })
    return
  }
  // Only a comment that takes the label's closer leaves the label unclosed; `[ %%` had none to take.
  if (nextClose(context.source.slice(start, end), 0) < 0) return
  if (startsInLabel(context, start, node.pos.startLine, closed)) context.report('comment-in-reference-label', start, end, path)
}

/** Whether the comment at `start` on the line `line` starts inside a label of its content. */
function startsInLabel(context: LintContext, start: number, line: number, closed: readonly ClosedNode[]): boolean {
  const scan = labelScan(context)
  const { source } = context
  const lineStart = context.lines[line - 1]?.start ?? 0
  const split = scan.split && start < scan.tableEnd
  // A comment behind the last cell of a row is no part of that cell.
  if (!split && scan.contentEnd > lineStart && start >= scan.contentEnd) return false
  const from = split ? partStart(source, lineStart, start, closed) : Math.max(lineStart, scan.contentStart)
  return leavesLabelOpen(source.slice(from, start), masked(source, from, start, closed))
}

/** Where the part of a split cell that holds `at` starts: behind the last bar that no closed node holds. */
function partStart(source: string, lineStart: number, at: number, closed: readonly ClosedNode[]): number {
  // Of nested nodes only the outermost counts. The bars and the nodes are both walked from the end.
  const outer: ClosedNode[] = []
  for (const node of closed) if (node.end > (outer.at(-1)?.end ?? 0)) outer.push(node)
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

/** C2-I-072: a shortcut reference is a bracket pair that a label behind it would take. */
function isShortcut(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut'
}

/** Stands for a character of a closed node: no bracket, space or part of a name. */
const MASK = '\ufffc'
/** The end of a closed node that no sigil may follow. */
const WORD_MASK = 'x'

/** C2-I-090, C2-I-129: whether the source before `at` ends in a character that no extension starts behind. */
function barsExtension(source: string, at: number): boolean {
  return isWordCharacter(codePointBefore(source, at)) || markBefore(source, at) === ':'
}

/** The source from `from` to `to` with the closed nodes in it masked. */
function masked(source: string, from: number, to: number, closed: readonly ClosedNode[]): string {
  let text = ''
  let at = from
  let previousEnd = -1
  let bars = false
  for (const { start, end, type } of closed) {
    if (end <= at || end > to) continue
    if (start > at) text += source.slice(at, start)
    if (start !== previousEnd) bars = barsExtension(source, start)
    previousEnd = end
    // A braced comment leaves what stands before it to decide.
    bars = (type === 'symbol' && source[end - 1] === ':') || (type === 'comment' && bars)
    text += MASK.repeat(end - Math.max(at, start) - 1) + (bars ? WORD_MASK : MASK)
    at = end
  }
  return text + source.slice(at, to)
}

function nextClose(text: string, from: number): number {
  let at = text.indexOf(']', from)
  while (at >= 0 && escaped(text, at)) at = text.indexOf(']', at + 1)
  return at
}

/** The character before `at` when no backslash escapes it. */
function markBefore(text: string, at: number): string {
  return at > 0 && !escaped(text, at - 1) ? text[at - 1] ?? '' : ''
}

type BracketKind = 'label' | 'note' | 'extension' | 'pair' | 'text'

// C2-I-094: the name of an inline extension, whose bracket holds content and no label.
const EXTENSION_NAME = /^(?:[A-Za-z]|[A-Za-z_][\w-]*[A-Za-z0-9])$/

function followsExtensionName(text: string, at: number): boolean {
  let start = at
  while (start > 0 && /[\w-]/.test(text[start - 1] ?? '')) start--
  const colon = start - 1
  return text[colon] === ':' && EXTENSION_NAME.test(text.slice(start, at)) && !escaped(text, colon) && !barsExtension(text, colon)
}

/** The bracket stack of a line. */
class OpenBrackets {
  private readonly open: BracketKind[] = []
  private notes = 0
  /** The last `]` that closed an ordinary pair. */
  private pairEnd = -1

  close(at: number): void {
    const kind = this.open.pop()
    if (kind === 'note') this.notes--
    if (kind === 'pair') this.pairEnd = at
  }

  /** Opens the `[` at `at` and returns where the scan goes on: a complete footnote label is passed whole (C2-I-076). */
  take(kind: BracketKind, ends: LabelEnds, at: number): number {
    if (kind === 'text') return at
    if (kind === 'label' && ends.source[at + 1] === '^') return Math.max(at, ends.close(at))
    this.open.push(kind === 'label' ? 'pair' : kind)
    if (kind === 'note') this.notes++
    return at
  }

  /** What the `[` at `at` opens where no `]` cuts a label short. */
  kind(text: string, ends: LabelEnds, at: number): BracketKind {
    if (followsExtensionName(text, at)) return 'extension'
    const before = markBefore(text, at)
    const next = text[at + 1]
    if (this.notes === 0) {
      // C2-I-089: an inline footnote holds no footnote reference and no inline footnote.
      // `{^` opens a superscript.
      if (before === '^' && markBefore(text, at - 1) !== '{') return 'note'
      if (next === '^' && before !== '!') return ends.isEmptyFootnote(at) ? 'text' : 'label'
    }
    // C2-I-078: a label that starts with an at-sign or a caret is no reference label.
    return at > 0 && this.pairEnd === at - 1 && next !== '@' && next !== '^' ? 'label' : 'pair'
  }
}

/** C2-I-076, C2-I-077: where a label of the line ends. The positions asked for only grow, so each end is found once. */
class LabelEnds {
  readonly source: string
  private bracket = 0
  private comment = 0

  constructor(source: string) { this.source = source }

  /** The `]` that closes a label opened at `at`, or -1 where a line comment or the end of the line comes first. */
  close(at: number): number {
    if (this.bracket <= at) this.bracket = orEnd(nextClose(this.source, at), this.source)
    if (this.comment <= at) this.comment = orEnd(this.source.slice(at).search(COMMENT_MARK) + at, this.source, at)
    return this.bracket < this.comment ? this.bracket : -1
  }

  /** C2-I-087: `[^]` has no label, so its `[` is text. */
  isEmptyFootnote(at: number): boolean {
    const close = this.close(at)
    return close >= 0 && /^[ \t]*$/.test(this.source.slice(at + 2, close))
  }
}

const COMMENT_MARK = /[ \t\u00a0]%%/

/** The last `%%` behind a space, or -1. */
function lastCommentIn(source: string): number {
  let at = source.lastIndexOf('%%')
  while (at > 0 && !isBoundarySpace(source.charCodeAt(at - 1))) at = source.lastIndexOf('%%', at - 1)
  return at > 0 ? at : -1
}

/** `found`, or the length of `source` where nothing was found from `from` on. */
function orEnd(found: number, source: string, from = 0): number {
  return found < from ? source.length : found
}

/** Whether the line `source` ends inside the label of a full reference or of a footnote reference. */
function leavesLabelOpen(source: string, text: string): boolean {
  if (!text.includes('][') && !text.includes('[^')) return false
  // A label ends at a `]` and fails at a line comment, also at one that reads as part of an atom here.
  const lastEnd = Math.max(lastCloseIn(source), lastCommentIn(source))
  const ends = new LabelEnds(source)
  const brackets = new OpenBrackets()
  const memo = emptyMemo()
  for (let at = 0; at < text.length; at++) {
    const mark = text[at]
    if (mark === '\\') at++
    else if (mark === '{') at = Math.max(at, readAttributeBlock(source, at, source.length, memo, null) - 1)
    else if (mark === ']') brackets.close(at)
    else if (mark === '[') {
      const kind = brackets.kind(text, ends, at)
      // C2-I-076: a label is taken whole up to the next `]` of the source, before any atom in it is read.
      if (kind === 'label' && lastEnd < at) return true
      at = brackets.take(kind, ends, at)
    }
  }
  return false
}

/** The last `]` that no backslash escapes, or -1. */
function lastCloseIn(source: string): number {
  let at = source.lastIndexOf(']')
  while (at >= 0 && escaped(source, at)) at = at === 0 ? -1 : source.lastIndexOf(']', at - 1)
  return at
}
