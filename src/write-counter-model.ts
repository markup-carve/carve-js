// C2-I-118, C2-W-069, C2-W-088: the reader's opener scan and pairing pass expose
// the pairs of one paragraph without constructing its inline tree. The writer
// checks this result against its tree readback while the counter is developed.
import { BRACKET_OPEN, COUNTER_MARK, DECIMAL_LINE, DEFINITION_LINE, OPEN_BRACE } from './write-tables.ts'
import type { Node } from './ast.ts'
import { foldLabel } from './ast-attributes.ts'
import { ENTER, EventCursor, SPAN } from './events.ts'
import { EMPHASIS, ESCAPE, FLAG_COLLAPSED, FLAG_SHORTCUT, HARD_BREAK, LABEL, LINK, SOFT_BREAK, STRONG } from './inline-kinds.ts'
import { scanInline } from './inline-scan.ts'
import { acquireInlineState, releaseInlineState } from './inline-state.ts'
import { ATOM, CLOSE, createLeaf, ESCAPE as WRITTEN_ESCAPE, leafText, modelContent, OPEN, TEXT } from './write-plan-model.ts'
import type { Writer } from './write-state.ts'

export type Pair = readonly [type: 'emphasis' | 'strong' | 'link', start: number, end: number, key: string | null]
interface CounterScan { pairs: Pair[], escapes: number[] }
interface OpenEvent { kind: number, start: number, flags: number, key: string | null }

const TYPE: Readonly<Record<number, Pair[0] | undefined>> = {
  [EMPHASIS]: 'emphasis', [STRONG]: 'strong', [LINK]: 'link',
}

function byteOffsets(source: string): Uint32Array {
  const byteAt = new Uint32Array(source.length + 1)
  for (let unit = 0, bytes = 0; unit < source.length; unit++) {
    const code = source.charCodeAt(unit)
    if (code < 0x80) bytes++
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && unit + 1 < source.length &&
      source.charCodeAt(unit + 1) >= 0xdc00 && source.charCodeAt(unit + 1) <= 0xdfff) {
      bytes += 4
      byteAt[unit + 1] = bytes
      unit++
    } else bytes += 3
    byteAt[unit + 1] = bytes
  }
  return byteAt
}

function lineSpans(lines: readonly string[]): number[] {
  const spans: number[] = []
  let at = 0
  for (const line of lines) {
    spans.push(at, at + line.length)
    at += line.length + 1
  }
  return spans
}

function supportedKind(kind: number): boolean {
  return TYPE[kind] !== undefined || kind === ESCAPE || kind === HARD_BREAK || kind === SOFT_BREAK || kind === LABEL
}

function recordPair(pairs: Pair[], open: OpenEvent, end: number, byteAt: Uint32Array): void {
  const name = TYPE[open.kind]
  if (name !== undefined) pairs.push([name, byteAt[open.start]!, byteAt[end]!, open.key])
}

function recordEscape(escapes: number[], kind: number, start: number, byteAt: Uint32Array): void {
  if (kind === ESCAPE) escapes.push(byteAt[start]!)
}

function recordLabel(stack: OpenEvent[], label: OpenEvent, end: number, source: string): void {
  const host = stack[stack.length - 1]
  if (host?.kind !== LINK) return
  const sourceKey = (host.flags & (FLAG_COLLAPSED | FLAG_SHORTCUT)) !== 0
    ? source.slice(host.start + 1, label.start - 1) : source.slice(label.start + 1, end - 1)
  host.key = foldLabel(sourceKey)
}

function recordLabelIfNeeded(stack: OpenEvent[], open: OpenEvent, end: number, source: string): void {
  if (open.kind === LABEL) recordLabel(stack, open, end, source)
}

function eventPairs(events: Int32Array, length: number, byteAt: Uint32Array, source: string): CounterScan | null {
  const cursor = new EventCursor(events, length)
  const stack: OpenEvent[] = []
  const pairs: Pair[] = []
  const escapes: number[] = []
  for (; cursor.more(); cursor.next()) {
    const type = cursor.type()
    if (type === SPAN) continue
    const kind = cursor.kind()
    if (type === ENTER) {
      if (!supportedKind(kind)) return null
      stack.push({ kind, start: cursor.start(), flags: cursor.flags(), key: null })
      recordEscape(escapes, kind, cursor.start(), byteAt)
    } else {
      const open = stack.pop()
      if (open === undefined || open.kind !== kind) return null
      recordLabelIfNeeded(stack, open, cursor.end(), source)
      recordPair(pairs, open, cursor.end(), byteAt)
    }
  }
  if (stack.length !== 0) return null
  return { pairs: pairs.sort((a, b) => a[1] - b[1] || b[2] - a[2]), escapes }
}

/** Positions of the reader's pairs, or null if another construct needs a tree decision. */
function counterScan(lines: readonly string[]): CounterScan | null {
  if (lines.length === 0) return { pairs: [], escapes: [] }
  const source = lines.join('\n')
  const byteAt = byteOffsets(source)
  const spans = lineSpans(lines)
  const state = acquireInlineState()
  try {
    // The scan keeps the C2-I-118 depth shadow and then pairs delimiters after
    // unformed brackets have lost their floor. It writes events, not AST nodes.
    scanInline(state, source, spans, 0, spans.length, true)
    return eventPairs(state.events, state.eventLength, byteAt, source)
  } finally {
    releaseInlineState(state)
  }
}

export function counterPairs(lines: readonly string[]): Pair[] | null {
  return counterScan(lines)?.pairs ?? null
}

/**
 * Kinds of extra parsed pairs whose openers belong to text of the intended paragraph. A changed key or an absent
 * intended pair changes how the writer aligns its node lists, so those cases need the tree comparison.
 */
export function counterReportedKinds(w: Writer, paragraph: Node, lines: readonly string[]): string[] | null {
  if (paragraph.type !== 'paragraph' || !safeParagraphLines(lines) || w.linkKeys.size > 0 ||
    w.abbreviations.size > 0 || w.extensions.length > 0) return null
  const source = lines.join('\n')
  const expected = expectedPairs(w, paragraph, source)
  const actual = counterScan(lines)
  if (expected === null || actual === null) return null
  const leaf = createLeaf()
  modelContent(w, leaf, paragraph.children, 0)
  if (leaf.undecided !== null || leafText(leaf) !== source) return null
  return reportedKindsFromPairs(leaf, source, expected.pairs, actual.pairs)
}

function reportedKindsFromPairs(leaf: ReturnType<typeof createLeaf>, source: string,
  expected: readonly Pair[], actual: readonly Pair[]): string[] | null {
  const byteAt = byteOffsets(source)
  const kinds = new Set<string>()
  let wanted = 0
  for (const pair of actual) {
    const next = expected[wanted]
    if (next !== undefined && samePair(pair, next)) {
      wanted++
      continue
    }
    // At the same opener, a different key, extent, or owner is a changed intended node, not an extra construct.
    if (next !== undefined && next[1] <= pair[1]) return null
    const kind = reportedKindAt(leaf, source, byteAt, pair[1])
    if (kind === null) return null
    kinds.add(kind)
  }
  return wanted === expected.length ? [...kinds].sort() : null
}

function reportedKindAt(leaf: ReturnType<typeof createLeaf>, source: string,
  byteAt: Uint32Array, offset: number): string | null {
  let unit = 0
  while (unit < source.length && byteAt[unit]! < offset) unit++
  if (byteAt[unit] !== offset || leaf.kinds[unit] !== TEXT || leaf.owners[unit]?.type !== 'text') return null
  return source[unit] === OPEN_BRACE ? source.slice(unit, unit + 2) : source[unit] ?? null
}

function samePair(a: Pair, b: Pair): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
}

type Range = { start: number, end: number, open: boolean, close: boolean }

function leafRanges(leaf: ReturnType<typeof createLeaf>, byteAt: Uint32Array): { ranges: Map<Node, Range>, escapes: number[] } {
  const ranges = new Map<Node, { start: number, end: number, open: boolean, close: boolean }>()
  const escapes: number[] = []
  for (let at = 0; at < leaf.codes.length; at++) {
    const kind = leaf.kinds[at]
    if (kind === WRITTEN_ESCAPE) escapes.push(byteAt[at]!)
    if (kind !== OPEN && kind !== CLOSE && kind !== ATOM) continue
    const owner = leaf.owners[at]!
    if (owner.type !== 'link' && owner.type !== 'strong' && owner.type !== 'emphasis') continue
    const range = ranges.get(owner) ?? { start: at, end: at + 1, open: false, close: false }
    range.start = Math.min(range.start, at)
    range.end = at + 1
    range.open ||= kind === OPEN
    range.close ||= kind === CLOSE
    ranges.set(owner, range)
  }
  return { ranges, escapes }
}

function pairsOfRanges(ranges: ReadonlyMap<Node, Range>, byteAt: Uint32Array): Pair[] | null {
  const pairs: Pair[] = []
  for (const [owner, range] of ranges) {
    if (!range.open || !range.close || (owner.type !== 'link' && owner.type !== 'strong' && owner.type !== 'emphasis')) {
      return null
    }
    pairs.push([owner.type, byteAt[range.start]!, byteAt[range.end]!, owner.type === 'link' ? owner.key ?? null : null])
  }
  pairs.sort((a, b) => a[1] - b[1] || b[2] - a[2])
  return pairs
}

function expectedPairs(w: Writer, paragraph: Node, source: string): CounterScan | null {
  if (paragraph.type !== 'paragraph' || !modeledTree(paragraph) || treePairs(paragraph) === null) return null
  const leaf = createLeaf()
  modelContent(w, leaf, paragraph.children, 0)
  if (leaf.undecided !== null || leaf.lostValues.length > 0 || leafText(leaf) !== source) return null
  const byteAt = byteOffsets(source)
  const { ranges, escapes } = leafRanges(leaf, byteAt)
  const pairs = pairsOfRanges(ranges, byteAt)
  return pairs === null ? null : { pairs, escapes }
}

/** The counter compares only source fields it records; other AST fields still need a tree readback. */
function modeledTree(node: Node): boolean {
  const fields = node.type === 'paragraph' || node.type === 'emphasis' || node.type === 'strong'
    ? ['type', 'children', 'pos']
    : node.type === 'link' ? ['type', 'children', 'pos', 'key', 'namespace', 'refForm']
      : node.type === 'text' ? ['type', 'value', 'pos']
        : node.type === 'soft_break' || node.type === 'hard_break' ? ['type', 'pos'] : null
  if (fields === null || Object.keys(node).some((field) => !fields.includes(field))) return false
  return !('children' in node) || node.children.every(modeledTree)
}

/** Exact readback for a plain paragraph whose writer spelling has only modeled events. */
export function counterReadsBack(w: Writer, paragraph: Node, lines: readonly string[]): boolean | null {
  if (!safeParagraphLines(lines) || w.linkKeys.size > 0 || w.abbreviations.size > 0 || w.extensions.length > 0) return null
  const source = lines.join('\n')
  const expected = expectedPairs(w, paragraph, source)
  const actual = counterScan(lines)
  if (expected === null || actual === null) return null
  return JSON.stringify(expected) === JSON.stringify(actual)
}

function safeParagraphLines(lines: readonly string[]): boolean {
  if (lines.length === 0) return false
  return lines.every(safeParagraphLine)
}

function safeParagraphLine(line: string): boolean {
  if (badEdge(line)) return false
  if (COUNTER_MARK.test(line)) return false
  if (DECIMAL_LINE.test(line)) return false
  return line[0] !== BRACKET_OPEN || !DEFINITION_LINE.test(line)
}

function badEdge(line: string): boolean {
  return line.length === 0 || /^[ \t]/u.test(line) || /[\\ \t]$/u.test(line) || /[\r\u0000-\u0008]/u.test(line)
}

/** The same pairs as they appear in a completed paragraph tree, with positions. */
export function treePairs(paragraph: Node): Pair[] | null {
  if (paragraph.type !== 'paragraph') return null
  const pairs: Pair[] = []
  const pending: Node[] = [...paragraph.children]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const pair = treePairOf(node)
    if (pair === false) return null
    if (pair !== null) pairs.push(pair)
    if ('children' in node) for (const child of node.children) pending.push(child)
  }
  return pairs.sort((a, b) => a[1] - b[1] || b[2] - a[2])
}

function treePairOf(node: Node): Pair | null | false {
  if (node.type === 'link' || node.type === 'emphasis' || node.type === 'strong') {
    if (node.pos === undefined) return false
    return [node.type, node.pos.startOffset, node.pos.endOffset, node.type === 'link' ? node.key ?? null : null]
  }
  // A text node containing LF reads back as separate text and soft-break nodes.
  if (node.type === 'text') return node.value.includes('\n') ? false : null
  return node.type === 'soft_break' || node.type === 'hard_break' ? null : false
}

