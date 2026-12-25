// C2-W-146 tests the spelling of a group on the same masked source lines as lint.
import { escaped, pairedMarks, type ScheduledMark } from './pair-marks.ts'
import type { LayoutTrace } from './ast-inline.ts'
import { sourceLines } from './lint-source.ts'
import {
  childNodes, CHILDREN_ONLY, forEachSlot, NO_SLOTS, slotShape, SOURCE_ORDER, writtenCaption, type DocumentNode, type Node,
  type TextNode,
} from './ast.ts'
import { BarePairRounds } from './write-bare-pair-rounds.ts'
import { IN_CELL } from './write-inline-flags.ts'
import { createCheck } from './write-check-state.ts'
import { locateTexts, TextContexts } from './write-text-locations.ts'
import { textNode } from './write-inline-text.ts'
import { inQuotedBrace, visitQuotedMarks } from './write-quoted-brace.ts'
import { matchingFence } from './write-fences.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { isAttributeLine } from './lines.ts'
import { caretLineEscapes } from './write-carets.ts'
import { type Asked, hasMarksBelow, pairBoundary, pairEscapes, writesFallback } from './write-pairs.ts'
import { WriterFindings } from './write-lint-runs.ts'
import type { Writer } from './write-state.ts'
import { ESCAPED_HEADER, NOTE_PREFIX, PAIR_RUN, TABLE_PAIR_RUN } from './write-tables.ts'

// A necessary condition only. Syntax such as a strong opener, autolink or table pipe is not text.
const TEXT_MARK = /(?:^|[\s([{])[*/]\w|[*/_~=]\{|(?:^|\s)\{(?:[.#_a-zA-Z]|$)|~~~|:::(?:[^ \t]|$)/
const BLOCK_BRACE = /(?:^|[ \t])\{[.#_a-zA-Z]/m

function possibleText(source: string): boolean {
  // Lint masks opaque spans inside a tag, including angles in code.
  if (source.includes('<') && source.includes('>') && /<\/?[a-zA-Z][\w:-]*(?:\s|\/?>)/.test(source)) return true
  if (source.includes('|') || source.includes('~~~') || /:::[^ \t\n]/.test(source)) return true
  if (source.includes('*') && !source.includes('{')) return true
  if ((source.includes('*') || source.includes('/')) && /(?:^|[\s(\[]|\\\{)[*/]\w/.test(source)) return true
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
  // C2-X-023: a fallback written without its extension continues the text around it.
  function collectSibling(node: Node): void {
    const boundary = node.type !== 'small_caps' && node.type !== 'text' && !(node.type === 'inline_extension' && writesFallback(node))
    if (boundary) adjacent = false
    collect(node)
    if (boundary) adjacent = false
  }
  function collect(node: Node): void {
    const parentCell = cell
    if (node.type === 'table_cell') cell = true
    if (node.type === 'text') collectText(node)
    else if (node.type === 'include' || opaque.has(node)) {
      opaque.get(node)?.title?.forEach(collect)
      const caption = writtenCaption(node)
      if (caption) collect(caption)
    } else if (node.type === 'inline_extension' && node.source === undefined) (node.fallback ?? node.children).forEach(collectSibling)
    else if (node.type === 'block_extension' && node.source === undefined) node.fallback.forEach(collect)
    else forEachSlot(node, (children, step) => {
      if (step === 'longDescription') return
      const title = step === 'title' && node.type === 'code_block' ? titles?.get(node) : undefined
      if (node.type !== 'small_caps') adjacent = false
      for (const child of title ?? children) {
        if (step === 'title' && node.type === 'code_block' && child.type === 'text') contexts?.titles.add(child)
        collectSibling(child)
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

/** The texts of collapsed and shortcut labels with the key of their reference, which an escape in the label would change. */
export function collapsedReferenceTexts(group: readonly Node[]): Map<TextNode, string> {
  const texts = new Map<TextNode, string>()
  const pending: { node: Node, label: string | null }[] = group.map((node) => ({ node, label: null }))
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { node, label } = item
    if (node.type === 'text') {
      if (label !== null) texts.set(node, label)
      continue
    }
    const inside = label ?? ((node.type === 'link' || node.type === 'image') &&
      (node.refForm === 'collapsed' || node.refForm === 'shortcut') ? node.key ?? '' : null)
    forEachSlot(node, children => {
      for (const child of children) pending.push({ node: child, label: inside })
    })
  }
  return texts
}

const PROTECTED = -1
const FRAGMENT = -2

/** CC-8324 preserves ordinary pair requests in continued fragments. */
function* fragmentMarks(text: TextNode, marks: RegExp, label: boolean, joined?: JoinedMarks): Generator<number> {
  const cursor = { at: 0, brace: false, quote: 0 }
  let index = 0
  for (const mark of text.value.matchAll(marks)) {
    const at = joined?.positions[index]
    const quoted = joined?.quoted[index++] ?? inQuotedBrace(text.value, mark.index, cursor)
    yield label || quoted ? PROTECTED : at ?? FRAGMENT
  }
}

/** Backslashes alter the positions of these marks without changing their order. */
function* writtenMarks(tree: DocumentNode, source: string, chars: Uint32Array, opaque: ExtensionSources['opaque'],
  marks = REPORTABLE_MARKS, joined?: ReadonlyMap<object, JoinedMarks>): Generator<number> {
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

/** The marks of a joined text: the source offset of each, and whether it stands in a quoted attribute value there. */
interface JoinedMarks {
  positions: number[]
  quoted: boolean[]
}

/** A join removes the text position. The trace keeps the source of each piece, which holds the marks in the same order. */
function joinedMarks(source: string, trace: LayoutTrace, marks: RegExp): Map<object, JoinedMarks> {
  const found = new Map<object, JoinedMarks>()
  for (const [text, pieces] of trace.joined) {
    const joined: JoinedMarks = { positions: [], quoted: [] }
    for (const { start, end } of pieces) {
      // Each piece is inline content of its own, so a quote of one piece protects nothing in the next.
      const cursor = { at: 0, brace: false, quote: 0 }
      const piece = source.slice(start, end)
      for (const mark of piece.matchAll(marks)) {
        joined.positions.push(start + mark.index)
        joined.quoted.push(inQuotedBrace(piece, mark.index, cursor, true))
      }
    }
    found.set(text, joined)
  }
  return found
}

function scheduledPairs(asked: Asked, source: string, joined: string): Set<ScheduledMark> | null {
  const marks: ScheduledMark[] = ['=', '~', '_']
  const pairs = new Set(marks.filter(mark => joined.includes(mark)))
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

/** Takes the pair marks of `leaf` out of `asked` and returns them. */
function dropPairs(asked: Asked, leaf: TextNode): string {
  const offsets = asked.get(leaf) ?? []
  const isPair = (at: number): boolean => '_=~*'.includes(leaf.value[at] ?? '_')
  const kept = offsets.filter(at => !isPair(at))
  if (kept.length > 0) asked.set(leaf, kept)
  else asked.delete(leaf)
  return offsets.filter(isPair).map(at => leaf.value[at]).join('')
}

/** A pair opens and closes in one piece of a joined text, so what its whole value asks for gives only the kinds to look for. */
function dropJoinedPairs(asked: Asked, written: readonly number[], supplied: Generator<[TextNode, number]>,
  joined: ReadonlyMap<object, JoinedMarks>): string {
  const positions = new Set([...joined.values()].flatMap(marks => marks.positions))
  const leaves = new Set<TextNode>()
  for (const at of written) {
    const next = supplied.next()
    if (next.done) break
    if (positions.has(at)) leaves.add(next.value[0])
  }
  return [...leaves].map(leaf => dropPairs(asked, leaf)).join('')
}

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
    for (const leaf of leaves) dropPairs(this.asked, leaf)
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
    visitQuotedMarks(this.source, start, end, (at) => { this.quoted.add(at) })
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

interface SettledTree {
  tree: DocumentNode
  joined: ReadonlyMap<object, JoinedMarks> | undefined
}

function* pieceMarks(node: TextNode, joined: JoinedMarks | undefined,
  writable: ReadonlySet<number>): Generator<[TextNode, number, number]> {
  let index = 0
  for (const mark of node.value.matchAll(REPORTABLE_MARKS)) {
    const position = joined?.positions[index++]
    if (position !== undefined && writable.has(position)) yield [node, mark.index, position]
  }
}

/** A flattened leaf can supply delimiters that later become markup. Match only its surviving positions. */
function* settledMarks(w: Writer, source: string, written: readonly number[], group: readonly Node[],
  opaque: ExtensionSources['opaque'], { tree, joined }: SettledTree): Generator<[TextNode, number, number], void, void> {
  const contexts = new TextContexts()
  const leaves = textLeaves(group, opaque, w.plainTitles, contexts)
  const positions = new Set(written)
  const { starts } = locateTexts(createCheck(w), leaves, source, contexts, tree)
  const pieces = joined === undefined ? [] : [...textLeaves(tree.children, opaque)].filter(text => joined.has(text))
  let piece = 0
  for (const node of leaves) {
    const location = starts.get(node)
    if (location === undefined) {
      // A joined text has no one place in the source. It reads back in document order with its value.
      const read = pieces[piece]
      if (read?.value !== node.value) continue
      piece++
      yield* pieceMarks(node, joined?.get(read), positions)
      continue
    }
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
  opaque: ExtensionSources['opaque'], settled?: SettledTree): Generator<[TextNode, number, number], void, void> {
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
  trace?: LayoutTrace | null | undefined
}

/** Only starts inside a positioned text leaf can request an escape (C2-W-090, C2-W-107). */
export function askForText(w: Writer, source: string, tree: DocumentNode, group: readonly Node[], asked: Asked,
  { limit, settled, trace }: TextLint) {
  const { chars, lines } = sourceLines(source)
  const extensions = new ExtensionSources()
  extensions.scan(source, group, tree)
  // Without a trace a joined text has no positions, and only its pairs are matched, by the line breaks of the writer.
  const joined = trace ? joinedMarks(source, trace, REPORTABLE_MARKS) : undefined
  const written = [...writtenMarks(tree, source, chars, extensions.opaque, REPORTABLE_MARKS, joined)]
  const requests = fragmentRequests(w, group, written, extensions.opaque, asked, { limit, settled })
  const pairs = joined?.size ? dropJoinedPairs(asked, written, textMarks(group, extensions.opaque, w.plainTitles), joined) : ''
  const findings = new WriterFindings(source, lines, chars, new Set(written), trace ?? null)
  const { starts, batch, runs } = findings.collect(tree, scheduledPairs(asked, source, pairs), settled)
  if (batch) requests.includeLaterRounds()
  if (starts.size === 0) return requests
  const boundaries = new SpanBoundaries(source, starts, runs)
  const supplied = lintMarks(w, source, written, group, extensions.opaque, settled ? { tree, joined } : undefined)
  for (const [node, offset, at] of supplied) {
    if (at < 0) continue
    if (node.value[offset] !== source[at]) break
    const round = starts.get(at)
    if (round === undefined || round > limit) continue
    requests.add(node, offset, round, boundaries.dependent(at))
  }
  return requests
}

/** The offsets of the marks that the first round of C2-W-146 escapes in `source`, which reads as `tree`. */
export function sourceRequests(source: string, tree: DocumentNode, group: readonly Node[], trace: LayoutTrace): number[] {
  const { chars, lines } = sourceLines(source)
  const extensions = new ExtensionSources()
  extensions.scan(source, group, tree)
  const joined = joinedMarks(source, trace, REPORTABLE_MARKS)
  const written = new Set(writtenMarks(tree, source, chars, extensions.opaque, REPORTABLE_MARKS, joined))
  const { starts } = new WriterFindings(source, lines, chars, written, trace).collect(tree, null, true)
  return [...starts].flatMap(([at, round]) => round === 1 ? [at] : []).sort((a, b) => a - b)
}

function fragmentRequests(w: Writer, group: readonly Node[], written: readonly number[], opaque: ExtensionSources['opaque'],
  asked: Asked, { limit, settled }: TextLint): TextRequests {
  const requests = new TextRequests(asked)
  const fragments = settled && written.includes(FRAGMENT)
  if (!fragments && !w.wrapPoints?.size && !(asked.size > 0 && written.includes(PROTECTED))) return requests
  const unpositioned = matchUnpositioned(asked, written, textMarks(group, opaque, w.plainTitles))
  if (fragments) {
    const extra = pairEscapes(group, w.escapes, w.plainTitles)
    matchUnpositioned(extra, written, textMarks(group, opaque, w.plainTitles))
    for (const [node, offsets] of extra) {
      if (unpositioned.has(node)) asked.set(node, [...(asked.get(node) ?? []), ...offsets])
    }
  }
  requests.wrappedPairs(w, group, limit, unpositioned)
  return requests
}
