// C2-I-087, C2-I-089, C2-W-125 case eight: which links and spans that start with a caret a pending text `^[` lets form.
// The label behind `[^` runs to the next `]`, so a pair forms there only where it has no label, or where its content
// spells a `]` before its own closer.
import { childNodes, isBreak, type LinkNode, type Node, type SpanNode, writtenInlines } from './ast.ts'
import { BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, LABEL_MARK } from './write-tables.ts'

/** A `]`, or the start of a line comment, which leaves the label without a closer (C2-I-077). */
const LABEL_STOP = /\]|(?:^|[ \t\n])%%/u
const NOT_SPELLED: ReadonlySet<string> = new Set(['type', 'pos', 'children', 'pairs'])

/** Whether a field of an inline node, or of its attributes, spells the end of a label: a label reads no atom (C2-I-076). */
function stopsLabel(field: unknown): boolean {
  if (typeof field === 'string') return LABEL_STOP.test(field)
  return typeof field === 'object' && field !== null && Object.values(field).some(stopsLabel)
}

function atomStopsLabel(node: Node): boolean {
  if (BRACKETED.has(node.type) || node.type === 'image' || node.type === 'footnote_ref' || node.type === 'citation_group') return true
  if (node.type === 'comment' && node.form === 'line') return true
  return Object.entries(node).some(([name, field]) => !NOT_SPELLED.has(name) && stopsLabel(field))
}

class LabelScan {
  blank = true
  private depth = 0

  /** Whether the written `nodes` end the label early. A text `]` without its `[` takes a backslash, so it does not. */
  ends(nodes: readonly Node[], from = 0): boolean {
    return nodes.some((node, at) => {
      if (node.type === 'text') return this.textEnds(at === 0 ? node.value.slice(from) : node.value)
      if (isBreak(node)) return false
      this.blank = false
      return atomStopsLabel(node) || this.ends(writtenInlines(node))
    })
  }

  private textEnds(value: string): boolean {
    if (/[^ \t\n]/u.test(value)) this.blank = false
    for (const [mark] of value.matchAll(/[[\]]/gu)) {
      if (mark === BRACKET_OPEN) this.depth++
      else if (mark === BRACKET_CLOSE && this.depth > 0) return true
    }
    return false
  }
}

function formsBehindNote(pair: LinkNode | SpanNode): boolean {
  const first = pair.children[0]
  if (first?.type !== 'text' || !first.value.startsWith(LABEL_MARK)) return false
  const scan = new LabelScan()
  return scan.ends(pair.children, LABEL_MARK.length) || scan.blank
}

/**
 * Whether `node` or a node below it is link or span text starting with a caret that a pending `^[` lets form. One inside
 * an inline footnote opens nothing there (C2-I-089), so it does not count.
 */
export function holdsCaretPair(memo: Map<Node, boolean>, node: Node): boolean {
  let holds = memo.get(node)
  if (holds === undefined) {
    holds = ((node.type === 'link' || node.type === 'span') && formsBehindNote(node)) ||
      (node.type !== 'inline_footnote' && childNodes(node).some((child) => holdsCaretPair(memo, child)))
    memo.set(node, holds)
  }
  return holds
}
