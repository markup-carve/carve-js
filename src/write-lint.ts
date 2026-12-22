// C2-W-146 tests the spelling of a group on the same masked source lines as lint.
import { escaped, pairedMarks, type ScheduledMark } from './pair-marks.ts'
import type { LayoutTrace } from './ast-inline.ts'
import { sourceLines } from './lint-source.ts'
import {
  childNodes, CHILDREN_ONLY, forEachSlot, isBreak, NO_SLOTS, slotShape, SOURCE_ORDER, writtenCaption, type DocumentNode, type Node,
  type TextNode,
} from './ast.ts'
import { BarePairRounds } from './write-bare-pair-rounds.ts'
import { IN_CELL } from './write-inline-flags.ts'
import { createCheck } from './write-check-state.ts'
import { locateTexts, TextContexts } from './write-text-locations.ts'
import { textNode } from './write-inline-text.ts'
import { inQuotedBrace } from './write-quoted-brace.ts'
import { matchingFence } from './write-fences.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { isAttributeLine } from './lines.ts'
import { caretLineEscapes } from './write-carets.ts'
import { type Asked, hasMarksBelow, pairBoundary, pairEscapes } from './write-pairs.ts'
import { WriterFindings } from './write-lint-runs.ts'
import type { Writer } from './write-state.ts'
import { ESCAPED_HEADER, NOTE_PREFIX, PAIR_RUN, TABLE_PAIR_RUN } from './write-tables.ts'

// A necessary condition only. Syntax such as a strong opener, autolink or table pipe is not text.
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
  // The text of a continued cell may have no contiguous source range.
  const continued = pairs && source.includes('|') && /(?:^|\n)[ \t>]*\+/.test(source)
  return { pairs, caret, text, exposed, continued }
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

  scan(source: string, group: readonly Node[], tree: DocumentNode): void {
    if (source.includes(':') || source.includes('```')) this.visit(group, tree.children)
  }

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

const REPORTABLE_MARKS = /[<*/_~={:|]/g

function textLeaves(nodes: readonly Node[], opaque: ExtensionSources['opaque'], titles?: Writer['plainTitles'],
  contexts?: TextContexts): TextNode[] {
  const leaves: TextNode[] = []
  let cell = false
  let adjacent = false
  function collectText(node: TextNode): void {
    if (cell) contexts?.cells.add(node)
    if (adjacent) contexts?.adjacent.add(node)
    leaves.push(node)
    adjacent = true
  }
  function collect(node: Node): void {
    const parentCell = cell
    if (node.type === 'table_cell') cell = true
    if (node.type === 'text') collectText(node)
    else if (node.type === 'include' || opaque.has(node)) {
      opaque.get(node)?.title?.forEach(collect)
      const caption = writtenCaption(node)
      if (caption) collect(caption)
    } else if (node.type === 'inline_extension' && node.source === undefined) (node.fallback ?? node.children).forEach(collect)
    else if (node.type === 'block_extension' && node.source === undefined) node.fallback.forEach(collect)
    else forEachSlot(node, (children, step) => {
      if (step === 'longDescription') return
      const title = step === 'title' && node.type === 'code_block' ? titles?.get(node) : undefined
      if (node.type !== 'small_caps') adjacent = false
      for (const child of title ?? children) {
        const boundary = child.type !== 'small_caps' && child.type !== 'text'
        if (boundary) adjacent = false
        if (step === 'title' && node.type === 'code_block' && child.type === 'text') contexts?.titles.add(child)
        collect(child)
        if (boundary) adjacent = false
      }
    }, SOURCE_ORDER)
    cell = parentCell
  }
  nodes.forEach(collect)
  return leaves
}

/** Every possible first mark in text, in slot order, even when readback coalesces adjacent nodes. */
function* textMarks(nodes: readonly Node[], opaque: ExtensionSources['opaque'],
  titles?: Writer['plainTitles'], marks = REPORTABLE_MARKS): Generator<[TextNode, number]> {
  for (const node of textLeaves(nodes, opaque, titles)) {
    for (const match of node.value.matchAll(marks)) yield [node, match.index]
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

const PROTECTED = -1
const FRAGMENT = -2

/** CC-8324 preserves ordinary pair requests in continued fragments. */
function* fragmentMarks(text: TextNode, marks: RegExp, label: boolean, positions?: readonly number[]): Generator<number> {
  const cursor = { at: 0, brace: false, quote: 0 }
  let index = 0
  for (const mark of text.value.matchAll(marks)) {
    const at = positions?.[index++]
    yield label || inQuotedBrace(text.value, mark.index, cursor) ? PROTECTED : at ?? FRAGMENT
  }
}

/** Backslashes alter the positions of these marks without changing their order. */
function* writtenMarks(tree: DocumentNode, source: string, chars: Uint32Array, opaque: ExtensionSources['opaque'],
  marks = REPORTABLE_MARKS, joined?: ReadonlyMap<Node, number[]>): Generator<number> {
  const labels = source.includes('[') ? collapsedReferenceTexts(tree.children) : undefined
  for (const text of textLeaves(tree.children, opaque)) {
    // A continuation row has no contiguous source span. Consume its marks on both
    // sides without assigning an offset belonging to the next positioned cell.
    if (text.pos === undefined || labels?.has(text)) {
      yield* fragmentMarks(text, marks, labels?.has(text) === true, joined?.get(text))
      continue
    }
    const from = chars[text.pos.startOffset]
    const end = chars[text.pos.endOffset]
    if (from === undefined || end === undefined) continue
    for (const match of source.slice(from, end).matchAll(marks)) yield from + match.index
  }
}

export const RECOVERED_MARKS = /[<>!*/_~={:|^}]/g

interface CellFragment {
  start: number
  end: number
  previous: CellFragment | undefined
}

/** A join removes the text position. The trace retains each fragment start and the offset just
 * past its joining space. A preceding text piece ends its fragment, a following one starts it. */
class JoinedMarks {
  readonly positions = new Map<Node, number[]>()
  private readonly source: string

  private readonly marks: RegExp

  constructor(source: string, trace: LayoutTrace, marks: RegExp) {
    this.marks = marks
    this.source = source
    for (const [node, block] of trace.blocks) {
      const spans = block.spans
      if (node.type !== 'table_cell' || !spans || spans.length <= 2) continue
      const starts = this.fragmentStarts(spans)
      const paragraph = node.children[0]
      if (paragraph?.type !== 'cell_paragraph') continue
      for (const child of paragraph.children) {
        const breaks = trace.breaks.get(child)
        if (child.type === 'text' && breaks) this.collect(child, breaks, starts)
      }
    }
  }

  private fragmentStarts(spans: readonly number[]): Map<number, CellFragment> {
    const starts = new Map<number, CellFragment>()
    let previous: CellFragment | undefined
    for (let at = 0; at < spans.length; at += 2) {
      const start = spans[at]
      const end = spans[at + 1]
      if (start === undefined || end === undefined || start === end) continue
      previous = { start, end, previous }
      starts.set(start, previous)
    }
    return starts
  }

  private collect(text: TextNode, breaks: readonly number[], starts: ReadonlyMap<number, CellFragment>): void {
    const positions: number[] = []
    for (let i = 0; i < breaks.length; i += 2) {
      const offset = breaks[i]
      const from = breaks[i + 1]
      if (offset === undefined || from === undefined) return
      const fragment = starts.get(from)
      if (!fragment) return
      if (i === 0 && fragment.previous) {
        this.piece(positions, text.value.slice(0, offset - 1), fragment.previous, true)
      }
      const next = breaks[i + 2]
      this.piece(positions, text.value.slice(offset, next === undefined ? undefined : next - 1), fragment, false)
    }
    this.positions.set(text, positions)
  }

  private piece(positions: number[], value: string, { start, end }: CellFragment, suffix: boolean): void {
    const count = value.match(this.marks)?.length ?? 0
    if (count === 0) return
    const matches = [...this.source.slice(start, end).matchAll(this.marks)]
    for (const mark of suffix ? matches.slice(-count) : matches.slice(0, count)) positions.push(start + mark.index)
  }
}

/** Mark positions in the spelling of restored content, matched to supplied text leaves in slot order. */
export function* recoveredMarks(group: readonly Node[], tree: DocumentNode, source: string,
  chars: Uint32Array, trace: LayoutTrace | null, titles?: Writer['plainTitles']): Generator<[TextNode, number, number]> {
  const joined = trace ? new JoinedMarks(source, trace, RECOVERED_MARKS).positions : undefined
  const extensions = new ExtensionSources()
  extensions.visit(group, tree.children)
  const marks = RECOVERED_MARKS
  const supplied = textMarks(group, extensions.opaque, titles, marks)
  for (const at of writtenMarks(tree, source, chars, extensions.opaque, marks, joined)) {
    const next = supplied.next()
    if (next.done) return
    if (at < 0) continue
    const [node, offset] = next.value
    if (node.value[offset] !== source[at]) return
    yield [node, offset, at]
  }
}

/** A recovered multiline slot still owns delimiter decisions across physical lines
 * (CC-2323). Only unescaped marks in written text can compete across a soft break. */
export class RecoveredBoundaries {
  private readonly crossLine = new Set<number>()
  private readonly isolated = new Set<TextNode>()
  private readonly source: string

  constructor(group: readonly Node[], tree: DocumentNode, source: string,
    positions: ReturnType<typeof sourceLines>, trace: LayoutTrace | null) {
    this.source = source
    const stars = new Map<number, number>()
    const slashes = new Map<number, number>()
    for (const [, , at] of recoveredMarks(group, tree, source, positions.chars, trace)) {
      const mark = source[at]
      if ((mark === '*' || mark === '/') && !escaped(source, at)) {
        const last = mark === '*' ? stars : slashes
        last.set(positions.offsetLines[at]!, at)
      }
    }
    const visit = (node: Node): void => {
      if (node.type === 'soft_break' && node.pos) {
        this.note(stars, node.pos.startLine, node.pos.endLine)
        this.note(slashes, node.pos.startLine, node.pos.endLine)
      } else forEachSlot(node, children => children.forEach(visit))
    }
    visit(tree)
    if (source.includes('|')) for (const node of group) this.visitQuoted(node, false)
  }

  private note(last: ReadonlyMap<number, number>, start: number, end: number): void {
    const at = last.get(start)
    if (at !== undefined && last.has(end)) this.crossLine.add(at)
  }

  /** The pinned quote fallback keeps an isolated pipe immediately before the closer (#6698). */
  private visitQuoted(node: Node, quoted: boolean): void {
    if (quoted && (node.type === 'strong' || node.type === 'emphasis')) {
      const end = node.children.at(-1)
      if (end?.type === 'text' && end.value === '|' && isBreak(node.children.at(-2))) this.isolated.add(end)
    }
    const inside = node.type === 'block_quote' || (quoted && node.type !== 'caption')
    forEachSlot(node, children => { for (const child of children) this.visitQuoted(child, inside) })
  }

  protects(node: TextNode, at: number): boolean {
    const mark = this.source[at]
    if (mark === '|') return this.isolated.has(node)
    return this.crossLine.has(at) && this.source[at + 1] !== '{' && this.source[at - 1] !== mark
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

type PairWriter = Pick<Writer, 'escapes' | 'wrapPoints'>

class TextRequests {
  depth = 1
  dependent: Asked | null = null
  readonly asked: Asked
  private readonly later: [TextNode, number, number, boolean][] = []

  constructor(asked: Asked) {
    this.asked = asked
  }

  // C2-B-223: a continuation has no contiguous text position. The
  // writer's line breaks still delimit independently scanned fragments.
  wrappedPairs(w: PairWriter, group: readonly Node[], limit: number, unpositioned: ReadonlySet<TextNode>): void {
    if (!w.wrapPoints || !unpositioned.size) return
    const visit = (nodes: readonly Node[]): void => {
      const leaves: TextNode[] = []
      for (const [i, node] of nodes.entries()) {
        if (node.type !== 'text') {
          forEachSlot(node, visit)
          continue
        }
        leaves.push(node)
        if (nodes[i + 1]?.type === 'text') continue
        // The table writer can join an incompatible wrap record (C2-L-035).
        // A positioned run on readback then uses the ordinary pair scan.
        if (leaves.some(leaf => w.wrapPoints?.has(leaf)) && leaves.some(leaf => unpositioned.has(leaf))) {
          const left = nodes[i - leaves.length]
          const right = nodes[i + 1]
          this.wrappedRun(w, leaves, limit, left ? pairBoundary(left)[1] : '', right ? pairBoundary(right)[0] : '')
        }
        leaves.length = 0
      }
    }
    visit(group)
  }

  private *pairMarks(leaves: readonly TextNode[]): Generator<[TextNode, number]> {
    for (const leaf of leaves) {
      for (const mark of leaf.value.matchAll(/[_=~*]/g)) yield [leaf, mark.index]
    }
  }

  private wrappedRun(w: PairWriter, leaves: readonly TextNode[], limit: number, left: string, right: string): void {
    // Leaf boundaries do not split a pair. Only a recorded line break does.
    const writer = { escapes: w.escapes, wrapPoints: w.wrapPoints, escapeTrace: null }
    const spelling = leaves.map(leaf => textNode(writer, leaf, IN_CELL)).join('')
    for (const leaf of leaves) {
      const keep = this.asked.get(leaf)?.filter(at => {
        const mark = leaf.value[at]
        return mark !== undefined && !'_=~*'.includes(mark)
      })
      if (keep?.length) this.asked.set(leaf, keep)
      else this.asked.delete(leaf)
    }
    const marks = this.pairMarks(leaves)
    const lines = spelling.split('\n')
    for (const [index, line] of lines.entries()) {
      const before = index === 0 ? left : ''
      const after = index + 1 === lines.length ? right : ''
      this.fragment(line, marks, limit, { start: 0, before, after })
    }
  }

  private fragment(line: string, marks: Generator<[TextNode, number]>, limit: number,
    run: { start: number, before: string, after: string }): void {
    const rounds = new Map<number, number>()
    const boundaries = new SpanBoundaries(line)
    pairedMarks(line, '**', 'markdown-strong-double-star', at => {
      if (boundaries.quoted.has(at)) return
      rounds.set(at, 1)
      rounds.set(at + 1, 1)
    })
    for (const mark of ['~~', '~', '_', '='] as const) {
      if (!line.includes(mark)) continue
      const pairs = new BarePairRounds(mark, line, run, rounds)
      for (const [at, round] of pairs.requests(boundaries.quoted)) rounds.set(at, round)
    }
    boundaries.fragmentTriggers(rounds)
    for (const match of line.matchAll(/[_=~*]/g)) {
      const plain = marks.next()
      if (plain.done) break
      const round = rounds.get(match.index)
      if (round === undefined || round > limit) continue
      const [leaf, offset] = plain.value
      if (round === 1) this.add(leaf, offset, round, false)
      else this.later.push([leaf, offset, round, boundaries.dependent(match.index)])
    }
  }

  includeLaterRounds(): void {
    for (const [node, at, round, boundary] of this.later) this.add(node, at, round, boundary)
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

// A request inside an intact attribute can expose a span even after
// several successful rounds. Verify its first changes with the other
// triggers, before allowing a subsequent delimiter to hide that span.
class SpanBoundaries {
  readonly quoted = new Set<number>()
  private readonly triggers = new Set<number>()
  private readonly protectedAngles = new Set<number>()
  private readonly fragments: [number, number][] = []
  private readonly source: string

  constructor(source: string, starts?: ReadonlyMap<number, number>,
    runs?: readonly { start: number, end: number }[]) {
    this.source = source
    if (!source.includes('{')) return
    // A continuation fragment already consists only of a single text run.
    if (!runs) this.scan(0, source.length)
    else for (const run of runs) this.scan(run.start, run.end, starts)
  }

  private scan(from: number, to: number, starts?: ReadonlyMap<number, number>): void {
    // A brace inside a destination, reference key or code cannot begin a
    // text attribute. Never read past the end of the current run.
    const source = this.source
    let memo: ReturnType<typeof emptyMemo> | undefined
    for (let at = from; at < to; at++) {
      if (source[at] !== '{' || escaped(source, at)) continue
      const end = readAttributeBlock(source, at, to, memo ??= emptyMemo(), null)
      if (end < 0) continue
      if (starts) this.firstChanges(starts, at + 1, end)
      else this.quotedMarks(at, end)
      at = end - 1
    }
  }

  // Only an intact block can protect a quoted value. An escaped quotation
  // mark in ordinary text must not hide a later pair in the fragment.
  private quotedMarks(start: number, end: number): void {
    this.fragments.push([start + 1, end])
    const cursor = { at: start, brace: false, quote: 0 }
    for (let i = start + 1; i < end; i++) {
      if (/[_=~*]/.test(this.source.charAt(i)) && inQuotedBrace(this.source, i, cursor)) this.quoted.add(i)
    }
  }

  fragmentTriggers(starts: ReadonlyMap<number, number>): void {
    for (const [start, end] of this.fragments) this.firstChanges(starts, start, end)
  }

  private firstChanges(starts: ReadonlyMap<number, number>, start: number, end: number): void {
    let first = Infinity
    for (let i = start; i < end; i++) if (!this.quoted.has(i)) first = Math.min(first, starts.get(i) ?? Infinity)
    if (first === Infinity) return
    for (let i = start; i < end; i++) {
      if (starts.get(i) === first) this.triggers.add(i)
      else if (this.source[i] === '<' && starts.has(i)) this.protectedAngles.add(i)
    }
  }

  dependent(at: number): boolean {
    const source = this.source
    if (this.triggers.has(at)) return false
    // Invalidating a literal attribute may expose an autolink before a later tag request hides it.
    if (this.protectedAngles.has(at)) return true
    return source[at] === '*' || source[at] === '/' || source[at] === '{' || source[at - 1] === '{' || source[at + 1] === '}'
  }
}

// Keep the fragment's other requests even when it also contains a quoted value.
function matchUnpositioned(asked: Asked, written: readonly number[], supplied: Generator<[TextNode, number]>): Set<TextNode> {
  const unpositioned = new Set<TextNode>()
  const blocked = new Map<TextNode, Set<number>>()
  for (const at of written) {
    const next = supplied.next()
    if (next.done) break
    if (at >= 0) continue
    const [node, offset] = next.value
    unpositioned.add(node)
    if (at !== PROTECTED) continue
    const offsets = blocked.get(node)
    if (offsets) offsets.add(offset)
    else blocked.set(node, new Set([offset]))
  }
  for (const [node, offsets] of blocked) {
    const kept = asked.get(node)?.filter(at => !offsets.has(at))
    if (kept?.length) asked.set(node, kept)
    else asked.delete(node)
  }
  return unpositioned
}

/** A flattened leaf can supply delimiters that later become markup. Match only its surviving positions. */
function* settledMarks(w: Writer, source: string, written: readonly number[], group: readonly Node[],
  opaque: ExtensionSources['opaque'], tree: DocumentNode): Generator<[TextNode, number, number], void, void> {
  const contexts = new TextContexts()
  const leaves = textLeaves(group, opaque, w.plainTitles, contexts)
  const positions = new Set(written)
  const { starts } = locateTexts(createCheck(w), leaves, source, contexts, tree)
  for (const node of leaves) {
    const location = starts.get(node)
    if (location === undefined) continue
    const [start, escapes] = location
    let before = 0
    for (const mark of node.value.matchAll(REPORTABLE_MARKS)) {
      while ((escapes[before] ?? Infinity) <= mark.index) before++
      const position = start + mark.index + before
      if (positions.has(position)) yield [node, mark.index, position]
    }
  }
}

function* lintMarks(w: Writer, source: string, written: readonly number[], group: readonly Node[],
  opaque: ExtensionSources['opaque'], settled?: DocumentNode): Generator<[TextNode, number, number], void, void> {
  if (settled !== undefined) {
    yield* settledMarks(w, source, written, group, opaque, settled)
    return
  }
  const supplied = textMarks(group, opaque, w.plainTitles)
  for (const at of written) {
    const next = supplied.next()
    if (next.done) return
    yield [next.value[0], next.value[1], at]
  }
}

interface TextLint {
  limit: number
  /** Whether the group lost something, so the marks match the tree its source reads back to. */
  settled: boolean
  /** The escapes of the written source, which a recovered spelling holds apart from the writer. */
  escapes: Writer['escapes']
  trace?: LayoutTrace | null | undefined
}

/** Only starts inside a positioned text leaf can request an escape (C2-W-090, C2-W-107). */
export function askForText(w: Writer, source: string, tree: DocumentNode, group: readonly Node[], asked: Asked,
  { limit, settled, escapes, trace }: TextLint) {
  const { chars, lines } = sourceLines(source)
  const extensions = new ExtensionSources()
  extensions.scan(source, group, tree)
  let written = [...writtenMarks(tree, source, chars, extensions.opaque)]
  const requests = fragmentRequests(w, group, written, extensions.opaque, asked, { limit, settled, escapes })
  // Pair matching uses fragment boundaries above. Text rules need physical offsets on each restored line.
  if (trace) {
    const joined = new JoinedMarks(source, trace, REPORTABLE_MARKS)
    written = [...writtenMarks(tree, source, chars, extensions.opaque, REPORTABLE_MARKS, joined.positions)]
  }
  const findings = new WriterFindings(source, lines, chars, new Set(written))
  const { starts, batch, runs } = findings.collect(tree, scheduledPairs(asked, source), settled)
  if (batch) requests.includeLaterRounds()
  if (starts.size === 0) return requests
  const boundaries = new SpanBoundaries(source, starts, runs)
  const supplied = lintMarks(w, source, written, group, extensions.opaque, settled ? tree : undefined)
  for (const [node, offset, at] of supplied) {
    if (at < 0) continue
    if (node.value[offset] !== source[at]) break
    const round = starts.get(at)
    if (round === undefined || round > limit) continue
    requests.add(node, offset, round, boundaries.dependent(at))
  }
  return requests
}

function fragmentRequests(w: Writer, group: readonly Node[], written: readonly number[], opaque: ExtensionSources['opaque'],
  asked: Asked, { limit, settled, escapes }: TextLint): TextRequests {
  const requests = new TextRequests(asked)
  const fragments = settled && written.includes(FRAGMENT)
  if (!fragments && !w.wrapPoints?.size && !(asked.size > 0 && written.includes(PROTECTED))) return requests
  const unpositioned = matchUnpositioned(asked, written, textMarks(group, opaque, w.plainTitles))
  if (fragments) {
    const extra = pairEscapes(group, escapes, w.plainTitles)
    matchUnpositioned(extra, written, textMarks(group, opaque, w.plainTitles))
    for (const [node, offsets] of extra) {
      if (unpositioned.has(node)) asked.set(node, [...(asked.get(node) ?? []), ...offsets])
    }
  }
  requests.wrappedPairs({ escapes, wrapPoints: w.wrapPoints }, group, limit, unpositioned)
  return requests
}
