// Classify authored escapes and readback positions before pruning.
import {
  BRACKET_CLOSE, BRACKET_OPEN, BRACKET_OPEN_CODE, CLOSE_BRACE, DASH_MARK, DOUBLE_DASH_RUN, EDITORIAL_MARK, EMPTY_LABEL_END,
  ESCAPED_DASH, ESCAPE_CODE, ESCAPE_MARK, LABEL_MARK, MARK, MENTION_MARK, NAME_CHARACTER, NOTE_PREFIX, OPEN_BRACE, TAG_MARK,
  isBareMark, isBracketPrefixCode, isNameEndPunctuation,
} from './write-tables.ts'
import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, type DocumentNode, isInlineParent, type Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { parseChunk } from './write-check.ts'
import { utf8Length } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'
import type { ReadbackWriter, Writer } from './write-state.ts'

type PruneWriter = ReadbackWriter & Pick<Writer, 'parsed'>
/** C2-W-088, C2-W-125: only these opener shapes can lose a backslash without changing the ordered repair. */
/** A star after a break inside a pair can be a stale repair escape; one before a sibling pair can be a C2-W-125 seed. */
export function starAfterBreak(nodes: readonly Node[], byte: number, parent: Node | null): boolean {
  if (nodes.length > 8 && ordered(nodes)) return starIn(nodes, holderOf(nodes, byte), byte, parent)
  for (let index = 0; index < nodes.length; index++) {
    const pos = nodes[index]!.pos
    if (pos === undefined || byte < pos.startOffset || byte >= pos.endOffset) continue
    if (starIn(nodes, index, byte, parent)) return true
    if (nodes[index]!.type === 'text') return false
  }
  return false
}

/** The test of `starAfterBreak` at the sibling `index`, which holds `byte`, or -1 for none. */
function starIn(nodes: readonly Node[], index: number, byte: number, parent: Node | null): boolean {
  if (index < 0) return false
  const node = nodes[index]!
  if (node.type === 'text') return (parent?.type === 'emphasis' || parent?.type === 'strong') &&
    nodes[index - 1]?.type === 'soft_break'
  return starAfterBreak(childNodes(node), byte, node)
}

/** In siblings that do not overlap, the one that holds `byte`, or -1: only the first that ends behind it can. */
function holderOf(nodes: readonly Node[], byte: number): number {
  let low = 0
  let high = nodes.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (nodes[middle]!.pos!.endOffset <= byte) low = middle + 1
    else high = middle
  }
  return low < nodes.length && nodes[low]!.pos!.startOffset <= byte ? low : -1
}

const ORDERED = new WeakMap<readonly Node[], boolean>()

/** Whether every node of `nodes` has a position and each starts where the one before it ends or later. */
export function ordered(nodes: readonly Node[]): boolean {
  let known = ORDERED.get(nodes)
  if (known !== undefined) return known
  known = true
  for (let at = 0; at < nodes.length && known; at++) {
    const pos = nodes[at]!.pos
    if (pos === undefined || (at > 0 && pos.startOffset < nodes[at - 1]!.pos!.endOffset)) known = false
  }
  ORDERED.set(nodes, known)
  return known
}

/** Whether `starAfterBreak` can hold anywhere below `nodes`: a text after a soft break in emphasis or strong. */
function textAfterBreak(nodes: readonly Node[]): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const children = childNodes(node)
    if (node.type === 'emphasis' || node.type === 'strong') {
      for (let at = 1; at < children.length; at++) {
        if (children[at]!.type === 'text' && children[at - 1]!.type === 'soft_break') return true
      }
    }
    for (const child of children) pending.push(child)
  }
  return false
}

/**
 * The scan of `pruneGroupEscapes`: the UTF-8 offset of `scanned` in the source, and whether the parse of the source
 * holds a star `starAfterBreak` can find, so that each backslash costs no walk of what lies before it.
 */
export interface PruneScan {
  scanned: number
  byte: number
  stars: boolean | null
  /** The backslashes of the source that are no case-six escape behind a name and no escaped backslash, or null. */
  others: number | null
  /** The last match of each search, so that searches from increasing offsets read the source once. */
  found: Map<string, number>
}

/** `source.indexOf(needle, from)` for `from` that do not decrease while `source` stays as it is. */
function nextIndex(scan: PruneScan, source: string, needle: string, from: number): number {
  const last = scan.found.get(needle)
  if (last !== undefined && (last < 0 || last >= from)) return last
  const at = source.indexOf(needle, from)
  scan.found.set(needle, at)
  return at
}

/** The UTF-8 offset of `at` in `source`, for `at` that do not decrease within one scan. */
function scanByte(scan: PruneScan, source: string, at: number): number {
  scan.byte += utf8Length(source.slice(scan.scanned, at))
  scan.scanned = at
  return scan.byte
}

function prunableStar(w: PruneWriter, source: string, at: number, scan: PruneScan): boolean {
  if (w.parsed === null || !(scan.stars ??= textAfterBreak(w.parsed.children))) return false
  return starAfterBreak(w.parsed.children, scanByte(scan, source, at), null)
}

/**
 * Whether the parse opens a bare emphasis or strong at the mark behind the `\{` at `at`. Without the backslash `{` and
 * the mark read as one braced opener, so that pair cannot form and the backslash stays (C2-I-057).
 */
function opensBarePair(w: PruneWriter, source: string, at: number, scan: PruneScan): boolean {
  if (w.parsed === null) return false
  if (barePairCache.parsed !== w.parsed) barePairCache = { parsed: w.parsed, starts: barePairStarts(w.parsed.children) }
  return barePairCache.starts.has(scanByte(scan, source, at) + 2)
}

let barePairCache: { parsed: DocumentNode | null, starts: Set<number> } = { parsed: null, starts: new Set() }

function barePairStarts(nodes: readonly Node[]): Set<number> {
  const bytes = new Set<number>()
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'emphasis' || node.type === 'strong') && node.pos !== undefined) bytes.add(node.pos.startOffset)
    for (const child of childNodes(node)) pending.push(child)
  }
  return bytes
}

function prunableBracket(w: PruneWriter, source: string, at: number, scan: PruneScan): boolean {
  if (source.startsWith(EMPTY_LABEL_END, at + 2)) return !reportsBracketKind(w, source, scanByte(scan, source, at))
  if (!source.startsWith(DOUBLE_DASH_RUN, at + 2)) return false
  if (source[at - 1] !== NOTE_PREFIX) return true
  const close = nextIndex(scan, source, BRACKET_CLOSE, at + 2)
  const lineEnd = nextIndex(scan, source, '\n', at + 2)
  return close < 0 || (lineEnd >= 0 && close > lineEnd)
}

export function prunableOpener(w: PruneWriter, source: string, at: number, scan: PruneScan): boolean {
  const next = source[at + 1]
  if (next === MARK.strong) return prunableStar(w, source, at, scan)
  // C2-W-125, case five: behind a text `^[` whose caret pairs are ordinary brackets, link text can start with a bare caret.
  if (next === LABEL_MARK) return source[at - 1] === BRACKET_OPEN && !isNoteBracket(source, at - 1) && behindNoteOpener(source, at)
  if (next === BRACKET_OPEN) return prunableBracket(w, source, at, scan)
  if (next !== OPEN_BRACE) return false
  if (isBareMark(source[at + 2])) return !opensBarePair(w, source, at, scan)
  if (source[at + 2] !== EDITORIAL_MARK) return false
  const close = nextIndex(scan, source, CLOSE_BRACE, at + 3)
  const escapedDash = nextIndex(scan, source, ESCAPED_DASH, at + 3)
  if (close < 0) return false
  if (escapedDash < 0 || escapedDash > close) return true
  // C2-W-125: a round that reports a construct keeps the case backslash it placed beside it (C2-W-091).
  return close - at <= LONGEST_TAG_BRACE && !inHyphenRun(source, escapedDash) &&
    otherBackslashes(w, scan, source) === bracedNameEscapes(source, at, close) + 1
}

/** The case-six escapes behind a name between the brace at `at` and its closer. */
export function bracedNameEscapes(source: string, at: number, close: number): number {
  let count = 0
  for (let slash = source.indexOf(ESCAPE_MARK, at + 2); slash >= 0 && slash < close; slash = source.indexOf(ESCAPE_MARK, slash + 2)) {
    if (behindName(source, slash)) count++
  }
  return count
}

/**
 * The backslashes of `source` that escape a construct: the brace being pruned and those of other kinds. Only those in
 * text count; a code span, a destination or an attribute value holds its backslashes as they are.
 */
function otherBackslashes(w: PruneWriter, scan: PruneScan, source: string): number {
  if (scan.others !== null) return scan.others
  const ranges: [number, number][] = []
  const pending: Node[] = [...parseChunk(w, source).children]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text' && node.pos !== undefined) ranges.push([node.pos.startOffset, node.pos.endOffset])
    pushAll(pending, childNodes(node))
  }
  ranges.sort((a, b) => a[0] - b[0])
  const bytes = new TextEncoder().encode(source)
  let count = 0
  let range = 0
  for (let at = bytes.indexOf(ESCAPE_CODE); at >= 0; at = bytes.indexOf(ESCAPE_CODE, at + 2)) {
    while (range < ranges.length && ranges[range]![1] <= at) range++
    const inText = range < ranges.length && ranges[range]![0] <= at
    if (inText && bytes[at + 1] !== ESCAPE_CODE && isAsciiPunctuation(bytes[at + 1]!)) count++
  }
  return scan.others = count
}

/** C2-W-125 case six: the backslash at `at` stands directly behind a tag or mention name, not in a hyphen run. */
function behindName(source: string, at: number): boolean {
  const next = source[at + 1]
  if (!isNameEndPunctuation(source.charCodeAt(at + 1)) || (next === DASH_MARK && inHyphenRun(source, at))) return false
  let start = at
  for (;;) {
    const low = source.charCodeAt(start - 1)
    const width = low >= 0xdc00 && low <= 0xdfff && start >= 2 ? 2 : 1
    if (start - width < 0 || !NAME_CHARACTER.test(source.slice(start - width, start))) break
    start -= width
  }
  return start < at && (source[start - 1] === TAG_MARK || source[start - 1] === MENTION_MARK)
}

// A longer brace keeps its backslash, so the scan of each candidate stays short.
const LONGEST_TAG_BRACE = 256

/**
 * C2-W-090, C2-W-099: the `\-` at `at` escapes a hyphen run, a kind of a later round that keeps the brace escape of
 * an earlier one (C2-W-091). Otherwise it is the case-six backslash behind the name, which gives the tree alone, so
 * the brace escape of case one goes where no other construct takes a backslash (C2-W-125, carve#6687): `x{#a\-w}`,
 * `x{#a\--w}`, but `x\{#a\---}` and `x\{#a\-w} \*s*`.
 */
export function inHyphenRun(source: string, at: number): boolean {
  return source[at - 1] === DASH_MARK || (source[at + 2] === DASH_MARK && source[at + 3] === DASH_MARK)
}

/**
 * C2-I-089, C2-W-091: inside the brackets of a `^[` of the line, read bare, a `[^` can be an ordinary bracket of a note
 * that reads as text, so its backslash is one the procedure placed for a reported bracket and stays.
 */
function behindNoteOpener(source: string, at: number): boolean {
  const lineStart = source.lastIndexOf('\n', at) + 1
  if (noteSpanCache.source !== source || noteSpanCache.lineStart !== lineStart) {
    noteSpanCache = { source, lineStart, inside: noteSpans(source, lineStart) }
  }
  return noteSpanCache.inside.has(at)
}

let noteSpanCache: { source: string, lineStart: number, inside: Set<number> } = { source: '', lineStart: -1, inside: new Set() }

/** The offsets of the line at `lineStart` that stand inside the brackets of a `^[`, its backslashes read as text. */
function noteSpans(source: string, lineStart: number): Set<number> {
  const inside = new Set<number>()
  const open: boolean[] = []
  let notes = 0
  for (let at = lineStart; at < source.length && source[at] !== '\n'; at++) {
    if (notes > 0) inside.add(at)
    if (source[at] === BRACKET_OPEN) {
      const note = isNoteBracket(source, at)
      open.push(note)
      if (note) notes++
    } else if (source[at] === BRACKET_CLOSE && source[at - 1] !== ESCAPE_MARK && open.pop() === true) {
      notes--
    }
  }
  return inside
}

/** Whether the bracket at `at` follows a caret, with or without a backslash between them. */
function isNoteBracket(source: string, at: number): boolean {
  return source[at - 1] === NOTE_PREFIX || (source[at - 1] === ESCAPE_MARK && source[at - 2] === NOTE_PREFIX)
}

/**
 * C2-W-088: where the first round, which reads the text bare, reports the kind `[` in a leaf block, every run of `[`
 * there takes a backslash, which stays (C2-W-091). The bare parse reports it where a leaf block holds more nodes of one
 * type that open on a bracket than the same block of the tree.
 */
function reportsBracketKind(w: PruneWriter, source: string, byte: number): boolean {
  if (w.parsed === null) return false
  if (bracketKindCache.source !== source || bracketKindCache.parsed !== w.parsed) {
    bracketKindCache = { source, parsed: w.parsed, leaves: bracketKindLeaves(w, source, w.parsed) }
  }
  const leaves = bracketKindCache.leaves
  let low = 0
  let high = leaves.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (leaves[middle]![1] <= byte) low = middle + 1
    else high = middle
  }
  const leaf = leaves[low]
  return leaf !== undefined && leaf[0] <= byte && leaf[2]
}

let bracketKindCache: { source: string, parsed: DocumentNode | null, leaves: [number, number, boolean][] } =
  { source: '', parsed: null, leaves: [] }

/** The leaf blocks of `parsed` by their UTF-8 range in `source`, each with whether the bare parse reports `[` in it. */
function bracketKindLeaves(w: PruneWriter, source: string, parsed: DocumentNode): [number, number, boolean][] {
  const bare = source.replace(/\\([\s\S])/g, (escape, next: string) => (isAsciiPunctuation(next.charCodeAt(0)) ? next : escape))
  const bytes = new TextEncoder().encode(bare)
  const bareLeaves = leafBlocks(parseChunk(w, bare).children)
  const leaves = leafBlocks(parsed.children)
  return leaves.flatMap((leaf, index) => {
    if (leaf.pos === undefined) return []
    const other = bareLeaves[index]
    const reported = bareLeaves.length !== leaves.length || other === undefined || moreBracketNodes(other, leaf, bytes)
    return [[leaf.pos.startOffset, leaf.pos.endOffset, reported] as [number, number, boolean]]
  })
}

/** The leaf blocks below `nodes`, in document order. */
export function leafBlocks(nodes: readonly Node[]): Node[] {
  const leaves: Node[] = []
  const pending = [...nodes].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isInlineParent(node)) leaves.push(node)
    else pushReversed(pending, childNodes(node))
  }
  return leaves
}

/** Whether `bare` holds more nodes of a type that open on a bracket in `bytes` (`[`, `^[`, `![`) than `tree` holds. */
function moreBracketNodes(bare: Node, tree: Node, bytes: Uint8Array): boolean {
  const counts = new Map<string, number>()
  for (const node of descendants(bare)) {
    const start = node.pos?.startOffset ?? -1
    const opens = bytes[start] === BRACKET_OPEN_CODE || (bytes[start + 1] === BRACKET_OPEN_CODE && isBracketPrefixCode(bytes[start]))
    if (start >= 0 && opens) counts.set(node.type, (counts.get(node.type) ?? 0) + 1)
  }
  for (const node of descendants(tree)) {
    const count = counts.get(node.type)
    if (count !== undefined) counts.set(node.type, count - 1)
  }
  return [...counts.values()].some((count) => count > 0)
}

function descendants(root: Node): Node[] {
  const found: Node[] = []
  const pending = [...childNodes(root)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type !== 'text') found.push(node)
    for (const child of childNodes(node)) pending.push(child)
  }
  return found
}

/** Whether `parsed` reads back as the blocks of `group`. */
export function matchesGroup(parsed: readonly Node[], group: readonly Node[]): boolean {
  return parsed.length === group.length && parsed.every((node, index) => treesEqual(node, group[index]!))
}

function adjacentTexts(nodes: readonly Node[]): boolean {
  for (let at = 1; at < nodes.length; at++) if (nodes[at]!.type === 'text' && nodes[at - 1]!.type === 'text') return true
  return false
}

function isLineBreak(node: Node): boolean {
  return node.type === 'soft_break' || node.type === 'hard_break'
}

/** The inline nodes of `nodes` split at their line breaks, with the breaks. */
function inlineLines(nodes: readonly Node[]): { lines: Node[][], breaks: Node[] } {
  const lines: Node[][] = [[]]
  const breaks: Node[] = []
  for (const node of nodes) {
    if (isLineBreak(node)) {
      breaks.push(node)
      lines.push([])
    } else {
      lines[lines.length - 1]!.push(node)
    }
  }
  return { lines, breaks }
}

/** `differingRanges` for inline lists with line breaks: line by line where both have the same lines. */
function differingLines(actual: readonly Node[], expected: readonly Node[], whole: [number, number], out: [number, number][]): void {
  const a = inlineLines(actual)
  const e = inlineLines(expected)
  if (a.lines.length < 2 || a.lines.length !== e.lines.length ||
    !a.breaks.every((node, at) => treesEqual(node, e.breaks[at]!))) {
    out.push(whole)
    return
  }
  for (let at = 0; at < a.lines.length; at++) {
    const line = a.lines[at]!
    if (treesEqual({ type: 'paragraph', children: line } as Node, { type: 'paragraph', children: e.lines[at]! } as Node)) continue
    const start = line[0]?.pos?.startOffset
    const end = line[line.length - 1]?.pos?.endOffset
    out.push(start === undefined || end === undefined ? whole : [start, end])
  }
}

/** The byte ranges of the topmost nodes of `actual` that differ from `expected`; `whole` is the range of their parent. */
export function differingRanges(actual: readonly Node[], expected: readonly Node[], whole: [number, number],
  out: [number, number][]): void {
  // An escape moves the nodes of its line, so inline lines compare as lines.
  if (actual.some(isLineBreak) || expected.some(isLineBreak)) {
    differingLines(actual, expected, whole, out)
    return
  }
  // Adjacent texts compare as one (C2-A-040), so their lists do not compare item by item.
  if (actual.length !== expected.length || adjacentTexts(actual) || adjacentTexts(expected)) {
    out.push(whole)
    return
  }
  for (let at = 0; at < actual.length; at++) {
    const a = actual[at]!
    const e = expected[at]!
    if (treesEqual(a, e)) continue
    const range: [number, number] = a.pos === undefined ? whole : [a.pos.startOffset, a.pos.endOffset]
    const inner = 'children' in a && Array.isArray(a.children) && 'children' in e && Array.isArray(e.children)
    if (inner && a.type === e.type && treesEqual({ ...a, children: [] } as Node, { ...e, children: [] } as Node)) {
      differingRanges(childNodes(a), childNodes(e), range, out)
    } else {
      out.push(range)
    }
  }
}
