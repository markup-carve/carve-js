// C2-W-088: a round escapes every potential opener of each kind its parse reports in a leaf block.
import { ATTRIBUTE_SHIELDS, type ModeSwitches } from './write-switches.ts'
import {
  BRACE_OPEN, BRACKET_OPEN, COMMENT_MARK, DASH_MARK, DASH_OFFSET, DASH_START, EDITORIAL_MARK, ESCAPE_CODE, LINE_FIRST, MARK, ONLY_HYPHENS,
  OPEN_BRACE, TREE_DASH_OFFSET, UNDERLINE_CODE, canOpenBare, isBareCode,
} from './write-tables.ts'
import { bracketFragments } from './write-bracket-run.ts'
import { pushAll } from './arrays.ts'
import { locateTexts, writtenNodes, type TextStarts } from './write-text-locations.ts'
export { locateTexts, writtenTextStarts } from './write-text-locations.ts'
export type { TextStarts } from './write-text-locations.ts'
import type { Node, TextNode } from './ast-nodes.ts'
import { childNodes, inlineTitleOf, isBreak, isInlineParent, type RubyNode, writtenCaption } from './ast.ts'
import { BRACED_MARKS } from './inline-tables.ts'
import { plainNameEnd } from './inline-atoms.ts'
import { isAsciiAlphanumeric, isMark, isWordCharacter } from './unicode.ts'
import { usesHardBreakOpener } from './write-hard-break-div.ts'
import { writesFallback } from './write-pairs.ts'
import { BRACKETED, type Check, CLOSING_MARKS, contentClosers, escapeAt, isEscaped } from './write-check.ts'

/** One leaf of the inline content of a block: a text node, a break, or the markup of another inline node. */
type Leaf = { text: TextNode, lineStart: boolean }
  | ({ text: null, kind: 'break' | 'markup' | 'space', dash?: boolean, mark?: string, backslash?: boolean } & MarkupEnd)

interface MarkupEnd {
  /** The last character the source holds here, where a bare name or a comment behind text ends it. */
  last?: number | undefined
  /** A bare name ends here. */
  name?: boolean
  /** The node has no spelling where it stands. */
  loses?: boolean
}

interface KindBlock {
  leaves: Leaf[]
  /** A node of the block has no spelling, so no candidate reads back and each mark keeps the backslash that shields its pair. */
  loses: boolean
  /** C2-W-075 may restore a reference after the kind rounds, changing which closer escapes remain needed. */
  reference: boolean
  /** The switches of the writer, whose `attributeShields` decides whether brackets in quoted values count; null where they do. */
  switches: ModeSwitches | null
  /** The place of each text node in `leaves`. */
  places?: Map<TextNode, number>
  brackets?: Map<TextNode, string>
  /** Each hyphen's zero-based run position, capped at two. */
  hyphenFollowers?: (Uint8Array | undefined)[]
}

/** Puts the text nodes of the inline content `nodes` into `owners` with their block. */
function addKindBlock(owners: Map<TextNode, KindBlock>, nodes: readonly Node[], bareBreaks: boolean, w: Check['w']): void {
  // A write beside the losses leaves out the nodes that were lost.
  const block: KindBlock = { leaves: [], loses: w.besideLosses, reference: hasReference(nodes), switches: w.switches }
  flatten(nodes, block.leaves, bareBreaks)
  block.places = new Map()
  block.leaves.forEach((leaf, index) => {
    if (leaf.text === null) {
      block.loses ||= leaf.loses === true
      return
    }
    block.loses ||= endsName(block.leaves[index - 1], leaf.text)
    owners.set(leaf.text, block)
    block.places!.set(leaf.text, index)
  })
}

/** C2-W-088: the text nodes of each block of `group`, in order, with the block that holds them. */
function kindBlocks(w: Check['w'], group: readonly Node[]): Map<TextNode, KindBlock> {
  const owners = new Map<TextNode, KindBlock>()
  const pending: [Node, boolean][] = group.map((node) => [node, false])
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const [node, bareBreaks] = item
    const title = inlineTitleOf(node)
    if (title !== undefined) addKindBlock(owners, title, bareBreaks, w)
    const caption = writtenCaption(node)
    if (caption !== undefined) pending.push([caption, bareBreaks])
    if (isInlineParent(node)) {
      addKindBlock(owners, childNodes(node), bareBreaks, w)
      continue
    }
    // C2-W-080: below a hard-break opener and in a line block a hard break is the bare line ending.
    const bare = bareBreaks || node.type === 'line_block' || (node.type === 'div' && usesHardBreakOpener(w, node))
    for (const child of childNodes(node)) pending.push([child, bare])
  }
  return owners
}

/** Whether a leaf block holds a reference whose spelling C2-W-075 may restore. */
function hasReference(nodes: readonly Node[]): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) return true
    pushAll(pending, childNodes(node))
  }
  return false
}

const kindBlockCache = new WeakMap<Check['w'], { group: readonly Node[], owners: Map<TextNode, KindBlock> }>()

/** `kindBlocks` of a group, kept while the rounds of the same writer repair the same blocks. */
function groupKindBlocks(check: Check, group: readonly Node[]): Map<TextNode, KindBlock> {
  const known = kindBlockCache.get(check.w)
  if (known !== undefined && known.group.length === group.length &&
    known.group.every((node, at) => node === group[at])) {
    return known.owners
  }
  const owners = kindBlocks(check.w, group)
  kindBlockCache.set(check.w, { group, owners })
  return owners
}

function flatten(nodes: readonly Node[], out: Leaf[], bareBreaks: boolean): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const before = out[out.length - 1]
      out.push({ text: node, lineStart: before === undefined || (before.text === null && before.kind === 'break') })
    } else if (isBreak(node)) out.push(breakLeaf(node, bareBreaks))
    else if (node.type === 'non_breaking_space') out.push({ text: null, kind: 'space' })
    else flattenMarkup(node, out, bareBreaks)
  }
}

function flattenMarkup(node: Node, out: Leaf[], bareBreaks: boolean): void {
  const before = lastWritten(out)
  // The source of a smart dash is hyphens that the written text joins (C2-W-099).
  const dash = node.type === 'smart_punctuation' && ONLY_HYPHENS.test(node.source)
  out.push({ text: null, kind: 'markup', dash })
  if (node.type === 'ruby') flattenPairs(node, out, bareBreaks)
  else flatten(childNodes(node), out, bareBreaks)
  const end = markupEnd(node, before)
  if (end !== null) {
    out.push({ text: null, kind: 'markup', dash, ...end })
    return
  }
  // The closer of a paired node starts with its mark in either form, so a text brace before it reads as `{` and that mark.
  const mark = BRACKETED.has(node.type) ? undefined : CLOSING_MARKS.get(node.type)
  out.push(mark === undefined ? { text: null, kind: 'markup', dash } : { text: null, kind: 'markup', dash, mark })
}

/** How the source of `node` ends where no closing mark ends it, `before` being the character before the node; else null. */
function markupEnd(node: Node, before: number | undefined): MarkupEnd | null {
  // C2-I-026: a braced comment counts as nothing for its neighbors.
  if (node.type === 'comment' && node.form === 'braced') return { last: before }
  // C2-A-175: these are written as their content.
  if (node.type === 'small_caps' || node.type === 'ruby') return { loses: true }
  if (node.type === 'inline_extension' && writesFallback(node)) return { loses: true }
  const name = writtenName(node)
  if (name === '') return null
  // C2-I-090, C2-I-092: no name forms behind a word character, and not every string is a name.
  const loses = node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined ||
    (before !== undefined && isWordCharacter(before)) || (node.type !== 'abbreviation' && plainNameEnd(name, 0) !== name.length)
  return { last: lastCodePoint(name), name: true, loses }
}

/** C2-I-092: whether `text` starts with a character that no backslash keeps apart from the name that `before` ends. */
function endsName(before: Leaf | undefined, text: TextNode): boolean {
  if (before === undefined || before.text !== null || before.name !== true) return false
  const next = text.value.codePointAt(0)
  return next !== undefined && next !== UNDERLINE_CODE && (isWordCharacter(next) || isMark(next))
}

/** The bare name that ends the source of `node`, or ''. */
function writtenName(node: Node): string {
  if (node.type === 'mention') return node.target
  if (node.type === 'tag') return node.name
  return node.type === 'abbreviation' ? node.key : ''
}

/** The last character the source of the leaves `out` holds, or undefined where a line start or a mark ends it. */
function lastWritten(out: readonly Leaf[]): number | undefined {
  for (let at = out.length - 1; at >= 0; at--) {
    const leaf = out[at]
    if (leaf === undefined || leaf.text === null) return leaf?.last
    if (leaf.text.value !== '') return lastCodePoint(leaf.text.value)
  }
  return undefined
}

function lastCodePoint(value: string): number | undefined {
  return value.codePointAt(value.length - 1 - (isLow(value, value.length - 1) ? 1 : 0))
}

/** The parentheses around an annotation are written, so no run crosses them (C2-A-175). */
function flattenPairs({ pairs }: RubyNode, out: Leaf[], bareBreaks: boolean): void {
  for (const { base, annotation } of pairs) {
    for (const list of [base, annotation]) {
      flatten(list, out, bareBreaks)
      out.push({ text: null, kind: 'markup' })
    }
  }
}

/** C2-I-047: the backslash of a written hard break is no whitespace, so a delimiter before it can open. */
function breakLeaf(node: Node, bareBreaks: boolean): Leaf {
  return node.type === 'hard_break' && !bareBreaks ? { text: null, kind: 'break', backslash: true } : { text: null, kind: 'break' }
}

/**
 * The kind of the opener escaped at `at`, as a key: `L` and the shape for a line start, else the escaped character,
 * with the mark of a braced opener and `-` twice for the second hyphen of a run (C2-W-090, C2-W-099).
 */
function kindKey(block: KindBlock, index: number, at: number, line: boolean): string {
  const value = textOf(block, index)
  if (line) return `L${lineShape(value)}`
  const ch = value[at]!
  if (ch === OPEN_BRACE && at + 1 < value.length && BRACED_MARKS.includes(value[at + 1]!)) return `${OPEN_BRACE}${value[at + 1]}`
  // C2-W-088: a brace that ends its text reads as a braced opener with the mark of the markup behind it.
  if (ch === OPEN_BRACE) return at + 1 < value.length ? OPEN_BRACE : `${OPEN_BRACE}${markBehind(block, index) ?? ''}`
  if (ch === DASH_MARK && ((hyphenFollowers(block, index)[at] ?? 0) > 0 || (at === 0 && isDash(block.leaves[index - 1])) ||
    dashNeighborOffset(block, index, at) !== undefined)) return DASH_START
  return ch
}

/** C2-W-090 and C2-W-125 case four: the escape relative to a lone text hyphen beside a tree dash. */
function dashNeighborOffset(block: KindBlock, index: number, at: number): number | undefined {
  const value = textOf(block, index)
  if (value[at - 1] === DASH_MARK || value[at + 1] === DASH_MARK) return undefined
  if (at === value.length - 1 && isDash(block.leaves[index + 1])) return TREE_DASH_OFFSET
  return at === 0 && isDash(block.leaves[index - 1]) ? 0 : undefined
}

function isDash(leaf: KindBlock['leaves'][number] | undefined): boolean {
  return leaf !== undefined && leaf.text === null && leaf.dash === true
}

/** The mark of the paired markup directly behind the text leaf `index`, or undefined. */
function markBehind(block: KindBlock, index: number): string | undefined {
  const next = block.leaves[index + 1]
  return next !== undefined && next.text === null ? next.mark : undefined
}

function textOf(block: KindBlock, index: number): string {
  return (block.leaves[index] as { text: TextNode }).text.value
}

/** Record each run's followers once, continuing through adjacent text leaves (C2-W-099). */
function scanHyphenFollowers(block: KindBlock): (Uint8Array | undefined)[] {
  const followers: (Uint8Array | undefined)[] = []
  let position = 0
  for (const leaf of block.leaves) {
    if (leaf.text === null) {
      position = 0
      followers.push(undefined)
      continue
    }
    const value = leaf.text.value
    const positions = new Uint8Array(value.length)
    for (let at = 0; at < value.length; at++) {
      if (value[at] === DASH_MARK) {
        positions[at] = position
        position = Math.min(position + 1, 2)
      } else position = 0
    }
    followers.push(positions)
  }
  return followers
}

/** The cached run positions of one text leaf. */
function hyphenFollowers(block: KindBlock, index: number): Uint8Array {
  block.hyphenFollowers ??= scanHyphenFollowers(block)
  const positions = block.hyphenFollowers[index]
  if (positions === undefined) throw new Error('text leaf missing from its kind block')
  return positions
}

/** The shape of a line opener: its first character, or `0` and the delimiter for an ordered marker. */
function lineShape(value: string): string {
  const end = markerEnd(value)
  if (end > 0) return `0${value[end] ?? ''}`
  return value[0] ?? ''
}

function markerEnd(value: string): number {
  let end = 0
  while (end < value.length && isAsciiAlphanumeric(value.charCodeAt(end))) end++
  return end
}

/** The offset that makes the line opener of kind `key` text, where `leaf` starts a line of that shape. */
function lineOffsets(key: string, leaf: { text: TextNode, lineStart: boolean }): number[] {
  const value = leaf.text.value
  if (!leaf.lineStart || value === '' || `L${lineShape(value)}` !== key) return []
  if (key.startsWith('L0')) return [markerEnd(value)]
  return [value.startsWith(DASH_START) ? DASH_OFFSET : 0]
}

/**
 * C2-W-099: the second hyphen of each run, where a run goes on over adjacent text nodes, or the hyphen beside a
 * written dash. C2-W-088: a single hyphen is no potential opener of this kind.
 */
function hyphenOffsets(block: KindBlock, index: number): number[] {
  const value = textOf(block, index)
  const offsets: number[] = []
  const followers = hyphenFollowers(block, index)
  for (let at = value.indexOf(DASH_MARK); at >= 0; at = value.indexOf(DASH_MARK, at + 1)) {
    const offset = followers[at] === DASH_OFFSET ? 0 : dashNeighborOffset(block, index, at)
    if (offset !== undefined) offsets.push(at + offset)
  }
  return offsets
}

/** The first character of each run of the kind, and of `/` and `*` each one that can open. */
function charOffsets(key: string, block: KindBlock, index: number, value: string): number[] {
  const offsets: number[] = []
  const ch = key.charCodeAt(0)
  const delimiter = isBareCode(ch)
  for (let at = value.indexOf(key[0]!); at >= 0; at = value.indexOf(key[0]!, at + 1)) {
    if (key.length === 2 && (at + 1 < value.length ? value[at + 1] : markBehind(block, index)) !== key[1]) continue
    const opens = delimiter ? canOpen(block, index, at) :
      key.length > 1 && ch === BRACE_OPEN || value.charCodeAt(at - 1) !== ch
    if (opens) offsets.push(at)
  }
  return offsets
}

/** The offsets of the openers of kind `key` in `value`, the text of a leaf of `block`. */
function kindOffsets(key: string, block: KindBlock, index: number): number[] {
  const leaf = block.leaves[index] as { text: TextNode, lineStart: boolean }
  if (key.startsWith('L')) return lineOffsets(key, leaf)
  if (key === DASH_START) return hyphenOffsets(block, index)
  const { value } = leaf.text
  const { switches } = block
  if (key !== BRACKET_OPEN || switches === null || !(switches.attributeShields || switches.tests(ATTRIBUTE_SHIELDS))) {
    return charOffsets(key, block, index, value)
  }
  block.brackets ??= bracketFragments(block.leaves.map(part => part.text))
  const shielded = block.brackets.get(leaf.text) ?? value
  if (shielded !== value) switches.note(ATTRIBUTE_SHIELDS)
  return charOffsets(key, block, index, switches.attributeShields ? shielded : value)
}

/** C2-I-047, C2-I-049: a delimiter whose neighbors let it open, by the characters written around it. */
function canOpen(block: KindBlock, index: number, at: number): boolean {
  const value = (block.leaves[index] as { text: TextNode }).text.value
  const ch = value.charCodeAt(at)
  const before = at > 0 ? value.codePointAt(at - 1 - (isLow(value, at - 1) ? 1 : 0))! : edge(block, index, -1)
  const after = at + 1 < value.length ? value.codePointAt(at + 1)! : edge(block, index, 1)
  if (before === ch || after === ch) return false
  return after !== -1 && canOpenBare(before, after)
}

function isLow(value: string, at: number): boolean {
  const code = value.charCodeAt(at)
  return code >= 0xdc00 && code <= 0xdfff && at > 0
}

/** The character next to a leaf, where a text leaf or a name before it stands there; -1 at a line edge, `!` beside other markup. */
function edge(block: KindBlock, index: number, step: number): number {
  const next = block.leaves[index + step]
  if (next === undefined) return -1
  if (next.text === null) return markupEdge(next, step, block.loses)
  const value = next.text.value
  return (step < 0 ? lastCodePoint(value) : value.codePointAt(0)) ?? 0x21
}

function markupEdge(leaf: Leaf & { text: null }, step: number, loses: boolean): number {
  if (leaf.backslash === true && step > 0) return ESCAPE_CODE
  if (leaf.kind === 'space') return 0x20
  if (leaf.kind === 'break') return -1
  return step < 0 && !loses && leaf.name === true ? leaf.last ?? 0x21 : 0x21
}

/**
 * Adds to the escapes of `check` every opener of each kind they report in their block, so the rounds are bounded by
 * the kinds, not by the escapes. A C2-W-125 trial, an escape among `noKind` or `lengthening` and a block opener inside
 * a line give no kind.
 */
export function escapeKinds(check: Check, group: readonly Node[], noKind: ReadonlySet<[TextNode, number]> = new Set(),
  starts?: TextStarts): void {
  addKinds(check, reportedKinds(check, group, noKind, starts))
}

/**
 * `escapeKinds` with the escapes `noKind` giving no kind unless `all`, and whether they change the kinds the round
 * adds: where they do not, the two forms of the pass are the same.
 */
export function escapeKindsBeside(check: Check, group: readonly Node[], noKind: ReadonlySet<[TextNode, number]>,
  all: boolean, starts?: TextStarts): boolean {
  const kept = reportedKinds(check, group, noKind, starts)
  const every = check.escapes.some((escape) => noKind.has(escape)) ? reportedKinds(check, group, new Set(), starts) : kept
  addKinds(check, all ? every : kept)
  return every.length !== kept.length || every.some(([block, key], at) => kept[at]![0] !== block || kept[at]![1] !== key)
}

/** The kinds of the openers a parse reported, each once per block (C2-W-088). */
export type ReportedKinds = readonly (readonly [KindBlock, string])[]

/**
 * The kinds of the constructs `check` reports, for the kind rescue. A braced comment takes its mark from the parse
 * that reported it, so this runs while that parse is the writer's current one. The rescue gives no line kind
 * (carve-rs keeps line openers out of its constructs for the same reason).
 */
export function constructKinds(check: Check, group: readonly Node[]): ReportedKinds {
  const openers = [...check.constructs]
  if (openers.length === 0) return []
  const braces = openers.some(([node, at]) => node.value[at] === OPEN_BRACE) ? braceContext(check, group) : null
  const owners = groupKindBlocks(check, group)
  const kinds: [KindBlock, string][] = []
  for (const [node, at] of openers) {
    const block = owners.get(node)
    if (block === undefined) continue
    const index = block.places?.get(node) ?? -1
    const inline = commentKind(braces, node, at) ?? kindKey(block, index, at, false)
    const line = at === 0 && (block.leaves[index] as { lineStart?: boolean })?.lineStart === true && inline === OPEN_BRACE
    kinds.push([block, line ? kindKey(block, index, at, true) : inline])
  }
  return kinds
}

/** C2-W-088, kind rescue: escapes every potential opener of each of the kinds, once per block and kind. */
export function escapeReportedKinds(check: Check, reported: readonly ReportedKinds[]): void {
  const done = new Map<KindBlock, Set<string>>()
  const kinds: [KindBlock, string][] = []
  for (const [block, key] of reported.flat()) {
    const keys = done.get(block) ?? new Set<string>()
    if (keys.has(key)) continue
    done.set(block, keys.add(key))
    kinds.push([block, key])
  }
  addKinds(check, kinds)
}

/** The kinds the escapes of `check` report, each once per block, in the order of the first escape that reports it. */
function reportedKinds(check: Check, group: readonly Node[], noKind: ReadonlySet<[TextNode, number]>,
  starts?: TextStarts): [KindBlock, string][] {
  const trials = new Set(check.trials)
  const candidates = check.escapes.filter((escape) => check.ownEscapes.get(escape[0])?.has(escape[1]) !== true &&
    !trials.has(escape) && !noKind.has(escape) && !check.lengthening.has(escape))
  const braces = candidates.some(([node, at]) => node.value[at] === OPEN_BRACE) ? braceContext(check, group, starts) : null
  const reported = candidates.filter(([node, at]) => reportedBrace(braces, node, at))
  const kinds: [KindBlock, string][] = []
  if (reported.length === 0) return kinds
  const owners = groupKindBlocks(check, group)
  const done = new Map<KindBlock, Set<string>>()
  for (const [node, at] of reported) {
    const block = owners.get(node)
    if (block === undefined) continue
    const key = reportedKey(check, block, node, at, braces)
    const keys = done.get(block) ?? new Set<string>()
    if (keys.has(key)) continue
    done.set(block, keys.add(key))
    kinds.push([block, key])
  }
  return kinds
}

function addKinds(check: Check, kinds: readonly [KindBlock, string][]): void {
  for (const [block, key] of kinds) {
    if (key.startsWith(OPEN_BRACE)) check.w.reportedBraceKinds.add(key)
    block.leaves.forEach((leaf, index) => {
      if (leaf.text === null) return
      for (const offset of kindOffsets(key, block, index)) {
        if (key === MARK.strong && !block.reference) {
          const reported = check.w.reportedStarEscapes.get(leaf.text) ?? new Set<number>()
          reported.add(offset)
          check.w.reportedStarEscapes.set(leaf.text, reported)
        }
        escapeAt(check, leaf.text, offset)
      }
    })
  }
}

function reportedKey(check: Check, block: KindBlock, node: TextNode, at: number, braces: BraceContext | null): string {
  const index = block.places?.get(node) ?? -1
  const inline = commentKind(braces, node, at) ?? kindKey(block, index, at, false)
  const line = check.lineEscapes.get(node)?.has(at) === true ||
    (at === 0 && (block.leaves[index] as { lineStart?: boolean })?.lineStart === true && inline === OPEN_BRACE)
  return line ? kindKey(block, index, at, true) : inline
}

interface BraceContext {
  bytes: Uint32Array
  ranges: [number, number][]
  starts: Map<TextNode, [number, readonly number[]]>
  /** The byte offsets where the parse holds a braced comment, `{%` or `{#`. */
  comments: Set<number>
}

/** Locate each written text leaf and each parsed text range once for the round. */
function braceContext(check: Check, group: readonly Node[], located?: TextStarts): BraceContext | null {
  const source = check.source
  const parsed = check.w.parsed
  if (source === null || parsed === null) return null
  const comments = new Set<number>()
  const { bytes, starts } = located ?? locateTexts(check, group, source)
  return { bytes, ranges: parsedTextRanges(parsed.children, comments), starts, comments }
}

/** Drop proposed brace repairs that the bare parse still holds as literal text. */
export function dropTextBraceRepairs(check: Check, group: readonly Node[]): void {
  if (!check.escapes.some((escape) => unclaimedBraceLine(check, escape) && !check.constructs.has(escape))) return
  const context = braceContext(check, group)
  check.escapes = check.escapes.filter((escape) => check.constructs.has(escape) ||
    !unclaimedBraceLine(check, escape) || !readAsSameText(context, escape[0]))
}

/** A line-start brace of text that the comparison proposed to escape. */
function unclaimedBraceLine(check: Check, [node, at]: [TextNode, number]): boolean {
  return at === 0 && node.value.startsWith(OPEN_BRACE) && check.lineEscapes.get(node)?.has(0) === true
}

/** The parse holds the leaf as one text node of exactly its written span, so nothing beside it changed how it reads. */
function readAsSameText(context: BraceContext | null, text: TextNode): boolean {
  const located = context?.starts.get(text)
  if (context === null || located === undefined) return false
  const [start, escapes] = located
  const from = context.bytes[start]!
  const range = context.ranges[rangeAfter(context.ranges, from) - 1]
  return range !== undefined && range[0] === from && range[1] === context.bytes[start + text.value.length + escapes.length]
}

/** The index of the first sorted range that starts after `byte`. */
function rangeAfter(ranges: readonly [number, number][], byte: number): number {
  let low = 0
  let high = ranges.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (ranges[middle]![0] <= byte) low = middle + 1
    else high = middle
  }
  return low
}

function parsedTextRanges(nodes: readonly Node[], comments: Set<number>): [number, number][] {
  const ranges: [number, number][] = []
  const parsedNodes: Node[] = [...nodes]
  for (let node = parsedNodes.pop(); node !== undefined; node = parsedNodes.pop()) {
    if (node.type === 'text' && node.pos !== undefined) ranges.push([node.pos.startOffset, node.pos.endOffset])
    if ((node.type === 'critic_comment' || (node.type === 'comment' && node.form === 'braced')) && node.pos !== undefined) {
      comments.add(node.pos.startOffset)
    }
    pushAll(parsedNodes, writtenNodes(node))
  }
  ranges.sort((a, b) => a[0] - b[0])
  return ranges
}

/** A brace still held by parsed text is a case repair, not a reported construct. */
function reportedBrace(context: BraceContext | null, text: TextNode, at: number): boolean {
  const byte = text.value[at] === OPEN_BRACE ? braceByte(context, text, at) : undefined
  if (byte === undefined || context === null) return true
  const low = rangeAfter(context.ranges, byte)
  return low === 0 || byte >= context.ranges[low - 1]![1]
}

/** The byte offset in the parsed source of the text brace at `at`, where the round located its text. */
function braceByte(context: BraceContext | null, text: TextNode, at: number): number | undefined {
  const located = context?.starts.get(text)
  if (located === undefined) return undefined
  const [start, escapes] = located
  let before = 0
  while (escapes[before] !== undefined && escapes[before]! < at) before++
  return context!.bytes[start + at + before]
}

/**
 * C2-W-088: a braced comment that the parse holds reports its opener with the mark behind the brace, `{%` or `{#`.
 * The same brace before an attribute block reports `{` (carve#6559), so the kind comes from the parse, not the text.
 */
function commentKind(context: BraceContext | null, text: TextNode, at: number): string | undefined {
  const mark = text.value[at + 1]
  if (text.value[at] !== OPEN_BRACE || (mark !== COMMENT_MARK && mark !== EDITORIAL_MARK)) return undefined
  const byte = braceByte(context, text, at)
  return byte !== undefined && context!.comments.has(byte) ? `${OPEN_BRACE}${mark}` : undefined
}

/**
 * C2-W-125, case five: a `[` that is escaped in the content of a bracketed node leaves the `]` that closes it in
 * the text bare, which would end that node early; that `]` takes its backslash in the same round.
 */
export function escapePartnerClosers(check: Check, group: readonly Node[]): void {
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!BRACKETED.has(node.type)) {
      for (const child of writtenNodes(node)) pending.push(child)
      continue
    }
    for (const [text, at, partner] of contentClosers(node, () => true, check.w.switches, pending)) {
      if (partner !== null && isEscaped(check, partner[0], partner[1])) escapeAt(check, text, at)
    }
  }
}

function isLineOpener(leaf: { text: TextNode, lineStart: boolean }, at: number): boolean {
  if (!leaf.lineStart) return false
  const value = leaf.text.value
  if (!isAsciiAlphanumeric(value.charCodeAt(0)) && !LINE_FIRST.includes(value[0] ?? '')) return false
  return kindOffsets(`L${lineShape(value)}`, { leaves: [leaf], loses: false, reference: false, switches: null }, 0).includes(at)
}

/** The kinds of the escapes `escapes` in `block`; without the parse a line-start escape may be of either kind. */
function planKinds(block: KindBlock, escapes: ReadonlyMap<TextNode, readonly number[]>): Set<string> {
  const keys = new Set<string>()
  block.leaves.forEach((leaf, index) => {
    if (leaf.text === null) return
    for (const at of escapes.get(leaf.text) ?? []) {
      const line = isLineOpener(leaf, at)
      const inline = kindKey(block, index, at, false)
      if (!line || inline !== OPEN_BRACE) keys.add(inline)
      if (line) keys.add(kindKey(block, index, at, true))
    }
  })
  return keys
}

function bareOpener(block: KindBlock, key: string, placed: ReadonlyMap<TextNode, readonly number[]>): boolean {
  return block.leaves.some((leaf, index) => {
    if (leaf.text === null) return false
    // A set: a leaf can hold one escape per character, and a lookup in the list per opener is quadratic.
    const there = new Set(placed.get(leaf.text) ?? [])
    return kindOffsets(key, block, index).some((offset) => !there.has(offset))
  })
}

/** Whether the escapes `escapes` of a plan leave an opener of one of their kinds outside `placed` (C2-W-010). */
export function leavesKindBare(w: Check['w'], group: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>,
  placed: ReadonlyMap<TextNode, readonly number[]>): boolean {
  for (const block of new Set(kindBlocks(w, group).values())) {
    for (const key of planKinds(block, escapes)) if (bareOpener(block, key, placed)) return true
  }
  return false
}
