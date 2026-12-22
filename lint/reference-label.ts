// C2-I-077: a line comment that starts inside a reference label. The rule asks whether the brackets before the comment
// leave a label open, reading the atoms and complete references of the parsed line first.
import { type Node } from '../src/ast.ts'
import { escaped } from '../src/pair-marks.ts'
import { type LintContext } from './types.ts'

/** The nodes whose brackets pair with nothing outside them. */
const CLOSED_NODES: readonly Node['type'][] = ['code', 'math', 'literal_inline', 'raw_inline', 'autolink', 'symbol', 'footnote_ref',
  'link', 'image', 'span', 'inline_footnote', 'inline_extension', 'critic_comment', 'comment', 'xref']
/** The nodes that hold inline content of their own; a table cell starts within its line. */
const CONTENT_NODES: readonly Node['type'][] = ['paragraph', 'heading', 'caption', 'definition_term', 'line', 'table_cell', 'cell_paragraph']
export const LABEL_COMMENT_NODES: readonly Node['type'][] = [...CLOSED_NODES, ...CONTENT_NODES]
const CLOSED: ReadonlySet<string> = new Set(CLOSED_NODES)
const CANDIDATE = /\[.*%%.*\]/

interface LabelScan {
  /** The ranges of the closed nodes that end on a line, for each line that could hold a finding. */
  closed: Map<number, [number, number][]>
  contentStart: number
}

const scans = new WeakMap<LintContext, LabelScan>()

function labelScan(context: LintContext): LabelScan {
  let scan = scans.get(context)
  if (scan === undefined) {
    scan = { closed: new Map(), contentStart: 0 }
    if (context.source.includes('%%')) {
      for (const line of context.lines) if (CANDIDATE.test(line.text)) scan.closed.set(line.number, [])
    }
    scans.set(context, scan)
  }
  return scan
}

export function commentInLabel(node: Node, path: string, context: LintContext): void {
  const scan = labelScan(context)
  if (scan.closed.size === 0 || node.pos === undefined) return
  const start = context.chars[node.pos.startOffset] ?? 0
  const end = context.chars[node.pos.endOffset] ?? context.source.length
  if (!CLOSED.has(node.type)) {
    scan.contentStart = start
    return
  }
  const closed = scan.closed.get(node.pos.endLine)
  if (closed === undefined) return
  if (node.type !== 'comment' || node.form !== 'line') {
    if (!isShortcut(node)) closed.push([start, end])
    return
  }
  // Only a comment that takes the label's closer leaves the label unclosed; `[ %%` had none to take.
  if (nextClose(context.source.slice(start, end), 0) < 0) return
  const from = Math.max(context.lines[node.pos.startLine - 1]?.start ?? 0, scan.contentStart)
  if (leavesLabelOpen(masked(context.source, from, start, closed))) context.report('comment-in-reference-label', start, end, path)
}

/** C2-I-072: a shortcut reference is a bracket pair that a label behind it would take. */
function isShortcut(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut'
}

/** The source from `from` to `to` with a letter for each character of the closed nodes in it. */
function masked(source: string, from: number, to: number, closed: readonly [number, number][]): string {
  let text = ''
  let at = from
  for (const [start, end] of closed) {
    if (end <= at || end > to) continue
    if (start > at) text += source.slice(at, start)
    text += 'x'.repeat(end - Math.max(at, start))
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

type BracketKind = 'label' | 'note' | 'pair' | 'text'

/** The bracket stack of a line: each open bracket with whether it opens an inline footnote. */
class OpenBrackets {
  private readonly open: boolean[] = []
  private notes = 0
  /** The last `]` that closed an ordinary pair. */
  private pairEnd = -1

  close(at: number): void {
    const note = this.open.pop()
    if (note === true) this.notes--
    if (note === false) this.pairEnd = at
  }

  push(kind: BracketKind): void {
    if (kind === 'text') return
    this.open.push(kind === 'note')
    if (kind === 'note') this.notes++
  }

  /** What the `[` at `at` opens where no `]` cuts a label short. */
  kind(text: string, at: number): BracketKind {
    const before = markBefore(text, at)
    const next = text[at + 1]
    if (this.notes === 0) {
      // C2-I-089: an inline footnote holds no footnote reference and no inline footnote.
      if (before === '^') return 'note'
      if (next === '^' && before !== '!') return emptyCaretLabel(text, at) ? 'text' : 'label'
    }
    // C2-I-078: a label that starts with an at-sign or a caret is no reference label.
    return at > 0 && this.pairEnd === at - 1 && next !== '@' && next !== '^' ? 'label' : 'pair'
  }
}

/** Whether `text` ends inside the label of a full reference or of a footnote reference. */
function leavesLabelOpen(text: string): boolean {
  const lastClose = text.lastIndexOf(']')
  const brackets = new OpenBrackets()
  for (let at = 0; at < text.length; at++) {
    const mark = text[at]
    if (mark === '\\') at++
    else if (mark === ']') brackets.close(at)
    else if (mark === '[') {
      const kind = brackets.kind(text, at)
      // C2-I-076: a label runs to the next `]` and holds every bracket before it.
      if (kind === 'label' && (lastClose < at || nextClose(text, at) < 0)) return true
      brackets.push(kind)
    }
  }
  return false
}

/** C2-I-087: `[^]` has no label, so its `[` is text. */
function emptyCaretLabel(text: string, at: number): boolean {
  const close = nextClose(text, at)
  return close >= 0 && text.slice(at + 2, close).trim() === ''
}
