// C2-I-087, C2-I-089, C2-W-125 case eight: which links and spans that start with a caret a pending text `^[` lets form.
// The label behind `[^` runs to the next `]`, so a pair forms there only where it has no label, or where its content
// spells a `]` before its own closer.
import { pushAll } from './arrays.ts'
import { childNodes, forEachSlot, isBreak, type LinkNode, type Node, type SpanNode, type TextNode, writtenInlines } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { CaretPairMemo } from './write-caret-memo.ts'
import { isBoundarySpace } from './unicode.ts'
import { maskQuotedBrackets } from './write-quoted-brace.ts'
import { recordedRaw, type ReadbackWriter, type Writer } from './write-state.ts'
import { ANY_CARET } from './write-switches.ts'
import { BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, ESCAPE_MARK, LABEL_MARK, LABEL_OPEN, NOTE_OPEN } from './write-tables.ts'

// The content is scanned as nodes and the attributes as their block; the other fields have no spelling (C2-A-193).
const NOT_SPELLED: ReadonlySet<string> = new Set(['type', 'children', 'pairs', 'attrs',
  'id', 'data', 'pos', 'segments', 'metadata', 'dir', 'lang', 'origin', 'expansion'])
const LINE_COMMENT = '%%'

/** Whether `spelling` holds a bare `]`, or the start of a line comment, which leaves the label without a closer (C2-I-077). */
export function endsLabel(spelling: string): boolean {
  for (let at = 0; at < spelling.length; at++) {
    if (spelling[at] === ESCAPE_MARK) at++
    else if (spelling[at] === BRACKET_CLOSE) return true
    else if (spelling.startsWith(LINE_COMMENT, at) && isBoundarySpace(spelling.charCodeAt(at - 1))) return true
  }
  return false
}

/** Whether a field of an inline node spells the end of a label: a label reads no atom (C2-I-076). */
function stopsLabel(field: unknown): boolean {
  if (typeof field === 'string') return endsLabel(field)
  return typeof field === 'object' && field !== null && Object.values(field).some(stopsLabel)
}

function atomStopsLabel(node: Node): boolean {
  if (BRACKETED.has(node.type) || node.type === 'image' || node.type === 'footnote_ref' || node.type === 'citation_group') return true
  // C2-W-059: a braced comment is written with a space before its value.
  if (node.type === 'comment') return node.form === 'line' || endsLabel(` ${node.value}`)
  return endsLabel(braceBlock(node)) || Object.entries(node).some(([name, field]) => !NOT_SPELLED.has(name) && stopsLabel(field))
}

function closers(value: string): number {
  return value.split(BRACKET_CLOSE).length - 1
}

class LabelScan {
  blank = true
  private depth = 0
  private readonly memo: CaretPairMemo

  constructor(memo: CaretPairMemo) {
    this.memo = memo
  }

  /** Whether the written `nodes` end the label early. A text `]` without its `[` takes a backslash, so it does not. */
  ends(nodes: readonly Node[], first: Node | null | undefined): boolean {
    return nodes.some((node) => {
      if (node.type === 'text') return this.textEnds(node === first ? node.value.slice(LABEL_MARK.length) : node.value)
      if (node.type === 'small_caps') return this.ends(node.children, first)
      // C2-I-087: the backslash that a hard break is written with is content of the label.
      if (isBreak(node)) {
        if (node.type === 'hard_break' && !this.memo.isBareBreak(node)) this.blank = false
        return false
      }
      this.blank = false
      return atomStopsLabel(node) || this.ends(writtenInlines(node), first)
    })
  }

  private textEnds(value: string): boolean {
    if (/[^ \t\n]/u.test(value)) this.blank = false
    // C2-I-033: a bracket in a quoted attribute value takes no backslash.
    if (closers(maskQuotedBrackets(value)) < closers(value)) return true
    for (const [mark] of value.matchAll(/[[\]]/gu)) {
      if (mark === BRACKET_OPEN) this.depth++
      else if (mark === BRACKET_CLOSE && this.depth > 0) return true
    }
    return false
  }
}

/**
 * The text that `nodes` are written with first, also in a ruby or small caps, which have no mark of their own (C2-A-175).
 * Null where something else is written first, undefined where nothing is.
 */
export function leadingText(nodes: readonly Node[]): TextNode | null | undefined {
  for (const node of nodes) {
    const found = node.type === 'text' ? node.value === '' ? undefined : node : leadingTextOf(node)
    if (found !== undefined) return found
  }
  return undefined
}

function leadingTextOf(node: Node): TextNode | null | undefined {
  if (node.type === 'small_caps') return leadingText(node.children)
  // A parenthesis stands behind the base of a ruby.
  return node.type === 'ruby' ? leadingText(node.pairs[0]?.base ?? []) ?? null : null
}

/** Link or span text that starts with a text caret, which can read as a footnote reference bare (C2-W-125, case five). */
export function startsWithCaret(node: Node): node is LinkNode | SpanNode {
  return (node.type === 'link' || node.type === 'span') && leadingText(node.children)?.value.startsWith(LABEL_MARK) === true
}

function formsBehindNote(pair: LinkNode | SpanNode, memo: CaretPairMemo): boolean {
  const scan = new LabelScan(memo)
  return scan.ends(pair.children, leadingText(pair.children)) || scan.blank
}

/**
 * Whether `node` or a node below it is link or span text starting with a caret that a pending `^[` lets form. One inside
 * an inline footnote opens nothing there (C2-I-089), so it does not count. With no `memo`, every such pair counts.
 */
export function holdsCaretPair(memo: CaretPairMemo | null, node: Node): boolean {
  if (memo === null) {
    return startsWithCaret(node) || (node.type !== 'inline_footnote' && childNodes(node).some((child) => holdsCaretPair(null, child)))
  }
  let holds = memo.found.get(node)
  if (holds === undefined) {
    holds = (startsWithCaret(node) && formsBehindNote(node, memo)) ||
      (node.type !== 'inline_footnote' && childNodes(node).some((child) => holdsCaretPair(memo, child)))
    memo.found.set(node, holds)
  }
  return holds
}

/** `holdsCaretPair` for the pairs that `w` counts. */
export function countsCaretPair(w: Pick<Writer, 'caretPairs' | 'switches'>, node: Node): boolean {
  const counts = holdsCaretPair(w.caretPairs, node)
  if (w.switches.tests(ANY_CARET) && counts !== holdsCaretPair(w.caretPairs === null ? w.switches.heldPairs : null, node)) {
    w.switches.note(ANY_CARET)
  }
  return counts
}

/** Link text that is a lone caret: `^a` or `^ a` would read as a footnote key, and the rounds decide those. */
export function caretText(link: LinkNode | SpanNode): boolean {
  return loneText(link.children) === LABEL_MARK
}

/** The value of the one text in `nodes`, also in small caps, which have no mark of their own; undefined where there is more. */
function loneText(nodes: readonly Node[]): string | undefined {
  const only = nodes.length === 1 ? nodes[0] : undefined
  return only?.type === 'small_caps' ? loneText(only.children) : only?.type === 'text' ? only.value : undefined
}

/**
 * Whether a link behind the escaped closers of a note keeps its caret bare: not a reference that spells it through its key,
 * nor one written as authored whose caret has a backslash (C2-W-075).
 */
export function keepCaret(w: ReadbackWriter | undefined, link: LinkNode): boolean {
  if (link.refForm === 'collapsed' || link.refForm === 'shortcut') return false
  const raw = w === undefined ? undefined : recordedRaw(w, link)
  return raw === undefined || raw.startsWith(LABEL_OPEN)
}

/**
 * Which caret pairs of a scan take the closers of a pending note, and which a pending note lets form at all; and whether
 * a closer behind such a pair takes a backslash too.
 */
export interface CaretPairs { records: (node: Node) => boolean, holds: (node: Node) => boolean, late: boolean }

/** The nodes whose content belongs to the inline sequence around them. */
const INSIDE_SEQUENCE: ReadonlySet<Node['type']> = new Set<Node['type']>(['emphasis', 'strong', 'underline', 'strike', 'highlight',
  'superscript', 'subscript', 'insert', 'delete', 'span', 'link', 'inline_extension', 'small_caps', 'ruby'])

/** Pushes the content of `node`, its first node last. A note ends with its inline sequence: `false` starts another. */
function pushInside(pending: (Node | boolean)[], node: Node): void {
  const inside: (Node | boolean)[] = []
  const carried = INSIDE_SEQUENCE.has(node.type)
  forEachSlot(node, (children) => {
    if (!carried) inside.push(false)
    for (const child of children) inside.push(child)
  })
  pushAll(pending, inside.reverse())
}

/** The pairs of `group` whose text starts with a caret and that stand behind a text `^[`. */
function pairsBehindNote(group: readonly Node[]): (LinkNode | SpanNode)[] {
  const found: (LinkNode | SpanNode)[] = []
  let noted = false
  // A boolean stands behind the content of a pair: a `^[` in there is balanced and ends with it.
  const pending: (Node | boolean)[] = [...group].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node === 'boolean') {
      noted = node
      continue
    }
    if (node.type === 'text') {
      noted ||= node.value.includes(NOTE_OPEN)
      continue
    }
    // In an inline footnote the caret is written bare already.
    if (node.type === 'inline_footnote') continue
    if (noted && startsWithCaret(node)) found.push(node)
    if (node.type === 'link' || node.type === 'span') pending.push(noted)
    pushInside(pending, node)
  }
  return found
}

/**
 * C2-W-088, C2-I-089: whether the leading caret of `node` stays bare. The first one Stage B meets in a group looks for
 * the pairs behind a text `^[`, and leaves them bare where all of them form there for certain.
 */
export function caretStaysBare(w: Pick<Writer, 'noteGroup' | 'notePairs' | 'noteCarets' | 'caretPairs' | 'switches'>,
  node: LinkNode | SpanNode): boolean {
  if (w.noteGroup !== null) {
    w.notePairs = pairsBehindNote(w.noteGroup)
    w.noteGroup = null
    const certain = certainPairs(w)
    if (certain.size === w.notePairs.length) w.noteCarets = certain
  }
  return w.noteCarets.has(node)
}

export function certainPairs(w: Pick<Writer, 'notePairs' | 'caretPairs' | 'switches'>): Set<Node> {
  const memo = w.caretPairs ?? (w.switches.tests(ANY_CARET) ? w.switches.heldPairs : null)
  const forming = memo === null ? [] : w.notePairs.filter((pair) => formsBehindNote(pair, memo))
  if (forming.length > 0) w.switches.note(ANY_CARET)
  return new Set(w.caretPairs === null ? [] : forming)
}
