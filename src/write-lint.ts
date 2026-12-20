// C2-W-146 tests the spelling of a group with the same data rules and source masks as lint.
import type { RuleId } from '../lint/catalog.ts'
import { runDataRules, startDataWalk } from '../lint/data-rules.ts'
import { maskLine, sourceContext, visit } from '../lint/visit.ts'
import { childNodes, CHILDREN_ONLY, forEachSlot, NO_SLOTS, slotShape, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { isAttributeLine } from './lines.ts'
import { caretLineEscapes } from './write-carets.ts'
import { type Asked, hasMarksBelow } from './write-pairs.ts'
import { WriterFindings } from './write-lint-runs.ts'
import type { Writer } from './write-state.ts'
import { ESCAPED_HEADER, NOTE_PREFIX, PAIR_RUN, TABLE_PAIR_RUN } from './write-tables.ts'

const RULES: ReadonlySet<RuleId> = new Set<RuleId>([
  'bare-html-tag', 'unclosed-inline-emphasis', 'emphasis-marker-before-attributes',
  'block-marker-as-text', 'table-shaped-paragraph',
])
const selected = (id: RuleId): boolean => RULES.has(id)

// A necessary condition only. Syntax such as a strong opener, autolink or table pipe is not text.
const REPORTABLE_MARKS = /[<*/_~={:|]/g
const TEXT_MARK = /(?:^|[\s([{])[*/]\w|[*/_~=]\{|\{(?:[.#_a-zA-Z]|$)|~~~|:::(?:\S|$)/
const BLOCK_BRACE = /(?:^|[ \t])\{[.#_a-zA-Z]/m

function possibleText(source: string): boolean {
  // Lint masks opaque spans inside a tag, including angles in code.
  if (source.includes('<') && source.includes('>') && /<\/?[a-zA-Z][\w:-]*(?:\s|\/?>)/.test(source)) return true
  if (source.includes('|') || source.includes('~~~') || /:::\S/.test(source)) return true
  if (source.includes('*') && !source.includes('{')) return true
  if (/(?:^|[\s(\[]|\\\{)[*/]\w/.test(source)) return true
  if (!source.includes('{')) return false
  if (/[*/_~=]\{/.test(source)) return true
  if (!BLOCK_BRACE.test(source)) return false
  return source.split('\n').some(line => {
    const match = BLOCK_BRACE.exec(line)
    return match !== null && !isAttributeLine(line, match.index + match[0].length - 2, line.length)
  })
}

export function lintCandidates(source: string, group: readonly Node[]) {
  // A sole table's unescaped |= head mark is syntax, not a text pair opener.
  const table = group.length === 1 && group[0]?.type === 'table'
  const pairMark = table ? TABLE_PAIR_RUN.test(source) || source.includes(ESCAPED_HEADER) : PAIR_RUN.test(source)
  return {
    pairs: pairMark && group.some(hasMarksBelow),
    caret: source.includes(NOTE_PREFIX),
    text: possibleText(source) && group.some(hasTextMark),
  }
}

function possibleValue(value: string): boolean {
  if (value.includes('<') || value.includes('|')) return true
  if (!value.includes('*') && !value.includes('/') && !value.includes('{') &&
    !value.includes('~~~') && !value.includes(':::')) return false
  return TEXT_MARK.test(value)
}

function markedChildren(children: readonly Node[]): boolean {
  // A supplied tree may split a candidate between adjacent text nodes.
  return children.some((child, at) => hasTextMark(child) ||
    (child.type === 'text' && children[at + 1]?.type === 'text'))
}

export function hasTextMark(node: Node): boolean {
  if (node.type === 'text') return possibleValue(node.value)
  const shape = slotShape(node)
  if (shape === NO_SLOTS) return false
  if (shape === CHILDREN_ONLY) return markedChildren(childNodes(node))
  let found = false
  forEachSlot(node, children => { found ||= markedChildren(children) })
  return found
}

/** Merge only caret escapes the candidate has not already placed. */
export function addMissingCaretEscapes(w: Pick<Writer, 'escapes'>, group: readonly Node[], asked: Asked): void {
  for (const [node, offsets] of caretLineEscapes(group)) {
    const missing = offsets.filter((at) => !(w.escapes.get(node) ?? []).includes(at))
    if (missing.length > 0) asked.set(node, [...(asked.get(node) ?? []), ...missing])
  }
}

/** C2-W-108: no options, control collection or suppression. Case two reports a formed closer. */
function reportedStarts(source: string, tree: DocumentNode) {
  const findings = new WriterFindings()
  const context = sourceContext(source, findings.report)
  const walk = startDataWalk(tree, context, selected, false)
  if (walk !== undefined) {
    context.dataWalk = walk
    visit(tree, '', context, null, 0)
    context.lines = context.lines.map(line => maskLine(line, context.leafMask))
    const lines = runDataRules(walk, context, selected, false)
    if (lines !== undefined && findings.starts.size > 0) findings.expand(lines.all(), walk.inline, context)
  }
  return { starts: findings.starts, chars: context.chars }
}

function textLeaves(nodes: readonly Node[]): TextNode[] {
  const leaves: TextNode[] = []
  function collect(node: Node): void {
    if (node.type === 'text') leaves.push(node)
    else forEachSlot(node, children => children.forEach(collect))
  }
  nodes.forEach(collect)
  return leaves
}

/** Every possible first mark in text, in slot order, even when readback coalesces adjacent nodes. */
function* textMarks(nodes: readonly Node[]): Generator<[TextNode, number]> {
  for (const node of textLeaves(nodes)) {
    for (const match of node.value.matchAll(REPORTABLE_MARKS)) yield [node, match.index]
  }
}

/** Backslashes alter the positions of these marks without changing their order. */
function* writtenMarks(tree: DocumentNode, source: string, chars: Uint32Array): Generator<number> {
  for (const text of textLeaves(tree.children)) {
    // A continuation row has no contiguous source span. Consume its marks on both
    // sides without assigning an offset belonging to the next positioned cell.
    if (text.pos === undefined) {
      for (const _mark of text.value.matchAll(REPORTABLE_MARKS)) yield -1
      continue
    }
    const from = chars[text.pos.startOffset]
    const end = chars[text.pos.endOffset]
    if (from === undefined || end === undefined) continue
    for (const match of source.slice(from, end).matchAll(REPORTABLE_MARKS)) yield from + match.index
  }
}

/** Only starts inside a positioned text leaf can request an escape (C2-W-090, C2-W-107). */
export function askForText(source: string, tree: DocumentNode, group: readonly Node[], asked: Asked): void {
  const { starts, chars } = reportedStarts(source, tree)
  if (starts.size === 0) return
  const supplied = textMarks(group)
  for (const at of writtenMarks(tree, source, chars)) {
    const next = supplied.next()
    if (next.done) return
    const [node, offset] = next.value
    if (at < 0) continue
    if (node.value[offset] !== source[at]) return
    if (!starts.has(at)) continue
    const offsets = asked.get(node)
    if (offsets === undefined) asked.set(node, [offset])
    else offsets.push(offset)
  }
}
