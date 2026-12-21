// C2-W-146 tests the spelling of a group on the same masked source lines as lint.
import type { ScheduledMark } from './pair-marks.ts'
import { sourceLines } from './lint-source.ts'
import {
  childNodes, CHILDREN_ONLY, forEachSlot, NO_SLOTS, slotShape, writtenCaption, type DocumentNode, type Node, type TextNode,
} from './ast.ts'
import { matchingFence } from './write-fences.ts'
import { isAttributeLine } from './lines.ts'
import { caretLineEscapes } from './write-carets.ts'
import { type Asked, hasMarksBelow } from './write-pairs.ts'
import { WriterFindings } from './write-lint-runs.ts'
import type { Writer } from './write-state.ts'
import { ESCAPED_HEADER, NOTE_PREFIX, PAIR_RUN, TABLE_PAIR_RUN } from './write-tables.ts'

// A necessary condition only. Syntax such as a strong opener, autolink or table pipe is not text.
const REPORTABLE_MARKS = /[<*/_~={:|]/g
const TEXT_MARK = /(?:^|[\s([{])[*/]\w|[*/_~=]\{|(?:^|\s)\{(?:[.#_a-zA-Z]|$)|~~~|:::(?:\S|$)/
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

// Frame pipes and strong delimiters in an ordinary cell cannot start a
// paragraph warning. Tags, attributes, nested content and captions still can.
function onlyCellText(group: readonly Node[], source: string): boolean {
  const table = group[0]
  if (group.length !== 1 || table?.type !== 'table' || table.caption !== undefined || /[<{\[]/.test(source)) return false
  return table.children.every(section => section.type === 'comment' || section.children.every(row =>
    row.type === 'comment' || row.children.every(cell => cell.children.every(block => block.type === 'cell_paragraph'))))
}

export function lintCandidates(source: string, group: readonly Node[], escapes: Writer['escapes']) {
  // A sole table's unescaped |= head mark is syntax, not a text pair opener.
  const table = group.length === 1 && group[0]?.type === 'table'
  const pairMark = table ? TABLE_PAIR_RUN.test(source) || source.includes(ESCAPED_HEADER) : PAIR_RUN.test(source)
  const pairs = pairMark && group.some(hasMarksBelow)
  const caret = source.includes(NOTE_PREFIX)
  const text = !onlyCellText(group, source) && possibleText(source) && group.some(node => unescapedMark(node, escapes))
  // A pair or caret can invalidate an otherwise valid attribute line.
  const exposed = !text && (pairs || caret) && source.includes('{') && group.some(hasTextMark)
  return { pairs, caret, text, exposed }
}

function possibleValue(value: string): boolean {
  // A symbol or formatted child can supply the rest of a fence run.
  if (value.includes('<') || value.includes('|') || value.endsWith(':') || value.endsWith('~')) return true
  if (!value.includes('*') && !value.includes('/') && !value.includes('{') &&
    !value.includes('~~~') && !value.includes(':::')) return false
  return TEXT_MARK.test(value)
}

function markedChildren(children: readonly Node[], escapes?: Writer['escapes']): boolean {
  // A supplied tree may split a candidate between adjacent text nodes.
  return children.some((child, at) => unescapedMark(child, escapes) ||
    (child.type === 'text' && children[at + 1]?.type === 'text'))
}

export function hasTextMark(node: Node): boolean {
  return unescapedMark(node)
}

function unescapedMark(node: Node, escapes?: Writer['escapes']): boolean {
  if (node.type === 'text') {
    // At the depth cap the line plan can already have escaped every text fence.
    return possibleValue(node.value) && !(escapes?.get(node)?.includes(0) && /^:+$/.test(node.value))
  }
  const shape = slotShape(node)
  if (shape === NO_SLOTS) return false
  if (shape === CHILDREN_ONLY) return markedChildren(childNodes(node), escapes)
  let found = false
  forEachSlot(node, children => { found ||= markedChildren(children, escapes) })
  return found
}

/** Merge only caret escapes the candidate has not already placed. */
export function addMissingCaretEscapes(w: Pick<Writer, 'escapes'>, group: readonly Node[], asked: Asked): void {
  for (const [node, offsets] of caretLineEscapes(group)) {
    const missing = offsets.filter((at) => !(w.escapes.get(node) ?? []).includes(at))
    if (missing.length > 0) asked.set(node, [...(asked.get(node) ?? []), ...missing])
  }
}

// A claimed extension emits its source body verbatim. The core readback can
// contain different text from its fallback. Match structural slots without
// relying on the number of adjacent text leaves on either side (C2-X-023).
class ExtensionSources {
  readonly opaque = new Map<Node, ReturnType<typeof matchingFence>>()

  visit(group: readonly Node[], read: readonly Node[]): void {
    let index = 0
    for (const node of group) {
      if (node.type === 'text') continue
      while (read[index]?.type === 'text') index++
      const actual = read[index++]
      if (actual === undefined) break
      this.match(node, actual)
    }
  }

  private match(node: Node, actual: Node): void {
    if ((node.type === 'inline_extension' || node.type === 'block_extension') && node.source !== undefined) {
      const expected = matchingFence(node)
      const readback = matchingFence(actual)
      this.opaque.set(node, readback && expected)
      this.opaque.set(actual, expected && readback)
      const caption = writtenCaption(node)
      const other = writtenCaption(actual)
      if (caption && other) this.match(caption, other)
      return
    }
    if (node.type !== actual.type || slotShape(node) === NO_SLOTS) return
    if (slotShape(node) === CHILDREN_ONLY) {
      this.visit(childNodes(node), childNodes(actual))
      return
    }
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(actual, (children, step) => { slots.set(step, children) })
    forEachSlot(node, (children, step) => { this.visit(children, slots.get(step) ?? []) })
  }
}

function textLeaves(nodes: readonly Node[], opaque: ExtensionSources['opaque']): TextNode[] {
  const leaves: TextNode[] = []
  function collect(node: Node): void {
    if (node.type === 'text') leaves.push(node)
    else if (opaque.has(node)) {
      opaque.get(node)?.title?.forEach(collect)
      const caption = writtenCaption(node)
      if (caption) collect(caption)
    } else forEachSlot(node, children => children.forEach(collect))
  }
  nodes.forEach(collect)
  return leaves
}

/** Every possible first mark in text, in slot order, even when readback coalesces adjacent nodes. */
function* textMarks(nodes: readonly Node[], opaque: ExtensionSources['opaque']): Generator<[TextNode, number]> {
  for (const node of textLeaves(nodes, opaque)) {
    for (const match of node.value.matchAll(REPORTABLE_MARKS)) yield [node, match.index]
  }
}

/** Escapes inside a collapsed label would also change its reference key. */
export function collapsedReferenceTexts(group: readonly Node[]): Set<TextNode> {
  const texts = new Set<TextNode>()
  const pending = group.map((node) => ({ node, label: false }))
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { node, label } = item
    if (node.type === 'text') {
      if (label) texts.add(node)
      continue
    }
    const inside = label || (node.type === 'link' || node.type === 'image') &&
      (node.refForm === 'collapsed' || node.refForm === 'shortcut')
    forEachSlot(node, children => {
      for (const child of children) pending.push({ node: child, label: inside })
    })
  }
  return texts
}

/** Backslashes alter the positions of these marks without changing their order. */
function* writtenMarks(tree: DocumentNode, source: string, chars: Uint32Array, opaque: ExtensionSources['opaque']): Generator<number> {
  const labels = source.includes('[') ? collapsedReferenceTexts(tree.children) : undefined
  for (const text of textLeaves(tree.children, opaque)) {
    // A continuation row has no contiguous source span. Consume its marks on both
    // sides without assigning an offset belonging to the next positioned cell.
    if (text.pos === undefined || labels?.has(text)) {
      for (const _mark of text.value.matchAll(REPORTABLE_MARKS)) yield -1
      continue
    }
    const from = chars[text.pos.startOffset]
    const end = chars[text.pos.endOffset]
    if (from === undefined || end === undefined) continue
    for (const match of source.slice(from, end).matchAll(REPORTABLE_MARKS)) yield from + match.index
  }
}

// Independent bare pairs can consume the same closer in successive rounds.
// Tilde pairs can cross adjacent leaves. Their width belongs to the written run.
function scheduledPairs(asked: Asked, source: string): Set<ScheduledMark> | null {
  const pairs = new Set<ScheduledMark>()
  if (source.includes('=<')) pairs.add('=')
  for (const [node, offsets] of asked) {
    for (const at of offsets) {
      const mark = node.value[at]
      if (mark !== '=' && mark !== '~' && mark !== '_') return null
      pairs.add(mark)
    }
  }
  if (pairs.has('~') && source.includes('~~')) pairs.add('~~')
  return pairs
}

class TextRequests {
  depth = 1
  dependent: Asked | null = null
  readonly asked: Asked

  constructor(asked: Asked) {
    this.asked = asked
  }

  add(node: TextNode, offset: number, round: number, atBoundary: boolean): void {
    this.depth = Math.max(this.depth, round)
    // Escaping either delimiter of a new span can hide a failed round.
    // First check the spelling without these later requests.
    const delayed = round > 1 && atBoundary
    const target = delayed ? (this.dependent ??= new Map<TextNode, number[]>()) : this.asked
    const offsets = target.get(node)
    if (offsets === undefined) target.set(node, [offset])
    else offsets.push(offset)
  }
}

function spanBoundary(source: string, at: number): boolean {
  return source[at] === '*' || source[at] === '/' || source[at] === '{' || source[at - 1] === '{' || source[at + 1] === '}'
}

// A joined cell or a reference key can have pair requests from the supplied
// tree. Drop those before they affect the schedule for positioned text.
function excludeUnwritable(asked: Asked, written: readonly number[], supplied: Generator<[TextNode, number]>): void {
  for (const at of written) {
    const next = supplied.next()
    if (next.done) return
    if (at < 0) asked.delete(next.value[0])
  }
}

/** Only starts inside a positioned text leaf can request an escape (C2-W-090, C2-W-107). */
export function askForText(source: string, tree: DocumentNode, group: readonly Node[], asked: Asked, limit: number) {
  const { chars, lines } = sourceLines(source)
  const extensions = new ExtensionSources()
  if (source.includes(':') || source.includes('```')) extensions.visit(group, tree.children)
  const written = [...writtenMarks(tree, source, chars, extensions.opaque)]
  if (asked.size > 0 && written.includes(-1)) excludeUnwritable(asked, written, textMarks(group, extensions.opaque))
  const starts = new WriterFindings(source, lines, chars, new Set(written)).collect(tree, scheduledPairs(asked, source))
  const requests = new TextRequests(asked)
  if (starts.size === 0) return requests
  const supplied = textMarks(group, extensions.opaque)
  for (const at of written) {
    const next = supplied.next()
    if (next.done) break
    const [node, offset] = next.value
    if (at < 0) continue
    if (node.value[offset] !== source[at]) break
    const round = starts.get(at)
    if (round === undefined || round > limit) continue
    requests.add(node, offset, round, spanBoundary(source, at))
  }
  return requests
}
