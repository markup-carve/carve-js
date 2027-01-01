// C2-W-146: the text the escaping procedure wrote is tested with the pair rules of lint, and each
// mark of a reported opening run takes a backslash, so canonical output does not fail them.
import {
  ANGLE_CLOSE, ANGLE_OPEN, BRACKET_OPEN, CLOSE_BRACE, ESCAPE_MARK, IMAGE_PREFIX, MARK, PAIR_MARK, PAIR_MARKS,
} from './write-tables.ts'
import { childNodes, type DocumentNode, forEachSlot, INLINE_PARENTS, titleOf, type Inline, type InlineExtensionNode, type Node,
  type ParagraphNode, type TextNode } from './ast.ts'
import type { Writer } from './write-state.ts'
import { firstAtOrAbove, pushAll, pushReversed } from './arrays.ts'
import { quoted } from './write-attributes.ts'
import { isEdgeSpaceAt, nextPair, pairEnd } from './pair-marks.ts'
import { doubles } from './write-inline-text.ts'
import { braceBlock } from './write-attributes.ts'

export const PAIR_RULES = [
  [MARK.underline, 'deprecated-bare-underline'], [MARK.strike, 'deprecated-bare-strike'], [MARK.highlight, 'deprecated-bare-highlight'],
  [MARK.strike.repeat(2), 'markdown-strikethrough-double-tilde'], [MARK.strong.repeat(2), 'markdown-strong-double-star'],
] as const

const PARENTS: ReadonlySet<string> = new Set(INLINE_PARENTS)

/** No text of the group holds a pair mark: the pair rules ask nothing of it. */
export const NO_PAIRS = 0
/** Plain paragraphs, whose pair escapes no enclosing spelling choice can change: they are placed before the write. */
export const EARLY_PAIRS = 1
/** Any other group with a pair mark: its pair escapes are tested once its other escapes are settled. */
export const LATE_PAIRS = 2
/** EARLY_PAIRS whose early escapes leave no mark that can open a pair, so a test of the same spelling finds none. */
export const EARLY_FINAL = 3

/** Whether every early escape of the group being read passed `opensNothing`. */
let earlyFinal = true

const WORD = /[\p{L}\p{N}]/u

const HOLDS_MARKS = 1
const ONLY_PLAIN = 2

/** HOLDS_MARKS where `value` holds a pair mark, ONLY_PLAIN where it holds only letters, digits and ` _~=*.,;:!?-`. */
function readText(value: string): number {
  let marks = 0
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at)
    const kind = code < 128 ? PLAIN[code]! : plainPoint(value, at)
    if (kind === 0) return marks | (PAIR_MARK.test(value.slice(at)) ? HOLDS_MARKS : 0)
    if (kind === PAIR_CODE) marks = HOLDS_MARKS
    else if (kind === ASTRAL) at++
  }
  return marks | ONLY_PLAIN
}

/** The kind of the character at `at` beyond ASCII: a letter or digit of one or two code units, else 0. */
function plainPoint(value: string, at: number): number {
  const point = value.codePointAt(at)!
  if (!WORD.test(String.fromCodePoint(point))) return 0
  return point > 0xffff ? ASTRAL : 1
}

const PAIR_CODE = 2
const ASTRAL = 3
const PLAIN = new Uint8Array(128)
for (const ch of '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ .,;:!?-') PLAIN[ch.charCodeAt(0)] = 1
for (const ch of PAIR_MARKS) PLAIN[ch.charCodeAt(0)] = PAIR_CODE

export function hasMarksBelow(node: Node): boolean {
  const stack = [node]
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (next.type === 'text') {
      if (PAIR_MARK.test(next.value)) return true
      continue
    }
    forEachSlot(next, (nodes) => { for (const child of nodes) stack.push(child) })
  }
  return false
}

function onlyText(children: readonly Node[]): boolean {
  for (const child of children) if (child.type !== 'text') return false
  return true
}

/** The pair escapes asked for, by text node: offsets in its value, unsorted, with a repeat where two rules ask. */
export type Asked = Map<TextNode, number[]>

/**
 * How the pair rules reach `group`: NO_PAIRS, EARLY_PAIRS or LATE_PAIRS, read in one walk. For EARLY_PAIRS, `early`
 * (empty on entry) receives the escapes they ask for under `escapes`, found in the same walk.
 */
export function pairReach(group: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>, early: Asked): number {
  let read = ONLY_PLAIN
  earlyFinal = true
  for (const node of group) {
    if ((read & ONLY_PLAIN) !== 0 && node.type === 'paragraph' && onlyText(node.children)) {
      read = readParagraph(node, read, escapes, early)
      continue
    }
    read &= ~ONLY_PLAIN
    if ((read & HOLDS_MARKS) === 0 && hasMarksBelow(node)) read |= HOLDS_MARKS
  }
  if ((read & HOLDS_MARKS) === 0) return NO_PAIRS
  if ((read & ONLY_PLAIN) === 0) {
    early.clear()
    return LATE_PAIRS
  }
  dropEscaped(early, escapes)
  return earlyFinal && early.size > 0 ? EARLY_FINAL : EARLY_PAIRS
}

/** `read` with the text of a paragraph of text nodes, and its pair escapes in `early` while the group stays plain. */
function readParagraph(node: ParagraphNode, read: number, escapes: ReadonlyMap<TextNode, readonly number[]>,
  early: Asked): number {
  let next = read
  for (const child of node.children as readonly TextNode[]) {
    const text = readText(child.value)
    next = (next | (text & HOLDS_MARKS)) & (text | HOLDS_MARKS)
  }
  // A node with metadata has slots beside its children (forEachSlot).
  if (node.metadata !== undefined && hasMarksBelow(node)) next |= HOLDS_MARKS
  if (next !== (HOLDS_MARKS | ONLY_PLAIN)) return next
  if (node.metadata === undefined) testChildren(node.children, escapes, early, true)
  else for (const [text, offsets] of pairEscapes([node], escapes)) {
    early.set(text, offsets)
    earlyFinal = false
  }
  return next
}

/**
 * One run of text and soft breaks as the writer spells it. The spelling is kept in slices; a character of it maps back
 * to its text node through `inserted`, the places of the backslashes the spelling adds, and `parts`, the start of each
 * text node or soft break in the run without them.
 */
interface Run {
  chunks: string[]
  length: number
  inserted: number[]
  parts: (TextNode | null)[]
  starts: number[]
  plain: number
}

function newRun(): Run {
  return { chunks: [], length: 0, inserted: [], parts: [], starts: [], plain: 0 }
}

function escapedAt(escapes: ReadonlyMap<TextNode, readonly number[]>, node: TextNode, at: number): boolean {
  const offsets = escapes.get(node)
  return offsets !== undefined && offsets[firstAtOrAbove(offsets, at)] === at
}

/** The doubled backslashes of the written run, including its line boundary. */
function doubledBackslashes(value: string): number[] {
  const out: number[] = []
  const cursor = { at: 0, brace: false, quote: 0 }
  for (let at = value.indexOf(ESCAPE_MARK); at >= 0; at = value.indexOf(ESCAPE_MARK, at + 1)) {
    if (at + 1 === value.length || value[at + 1] === '\n' || doubles(value, at, cursor)) out.push(at)
  }
  return out
}

function spell(run: Run, node: TextNode, escapes: ReadonlyMap<TextNode, readonly number[]>): void {
  const value = node.value
  const asked = escapes.get(node) ?? []
  const slashes = value.includes(ESCAPE_MARK) ? doubledBackslashes(value) : []
  run.parts.push(node)
  run.starts.push(run.plain)
  let from = 0
  let a = 0
  let b = 0
  // Each offset that is asked or a doubled backslash takes one backslash, in ascending order.
  for (let at = 0; ; at++) {
    while (a < asked.length && asked[a]! < at) a++
    while (b < slashes.length && slashes[b]! < at) b++
    at = Math.min(a < asked.length ? asked[a]! : value.length, b < slashes.length ? slashes[b]! : value.length)
    if (at >= value.length) break
    run.chunks.push(value.slice(from, at), '\\')
    run.length += at - from
    run.inserted.push(run.length)
    run.length++
    from = at
  }
  run.chunks.push(value.slice(from))
  run.length += value.length - from
  run.plain += value.length
}

function softBreak(run: Run): void {
  run.parts.push(null)
  run.starts.push(run.plain)
  run.chunks.push('\n')
  run.length++
  run.plain++
}

/** Asks for the character `at` of the spelling of `run`, unless the spelling added it. */
function askAt(run: Run, at: number, found: Asked): void {
  const added = firstAtOrAbove(run.inserted, at)
  if (run.inserted[added] === at) return
  const plain = at - added
  // The last part that starts at or before `plain`; an empty text node shares its start with the part behind it.
  const part = firstAtOrAbove(run.starts, plain + 1) - 1
  const node = run.parts[part]
  if (node !== null && node !== undefined) ask(found, node, plain - run.starts[part]!)
}

function ask(found: Asked, node: TextNode, at: number): void {
  const offsets = found.get(node)
  if (offsets === undefined) found.set(node, [at])
  else offsets.push(at)
}

function testRun(run: Run, found: Asked, before = '', after = ''): void {
  if (run.length === 0) return
  const source = `${before}${run.chunks.join('')}${after}`
  const shift = before.length
  for (const [mark, id] of PAIR_RULES) {
    for (let start = nextPair(source, mark, id, shift); start >= 0; start = nextPair(source, mark, id, pairEnd)) {
      if (pairEnd > shift + run.length) continue
      for (let at = start - shift; at < start - shift + mark.length; at++) askAt(run, at, found)
    }
  }
}

function testPlainText(node: TextNode, found: Asked, early: boolean): void {
  const value = node.value
  let offsets: number[] | undefined
  for (const [mark, id] of PAIR_RULES) {
    for (let start = nextPair(value, mark, id, 0); start >= 0; start = nextPair(value, mark, id, pairEnd)) {
      offsets ??= found.get(node) ?? []
      for (let at = start; at < start + mark.length; at++) offsets.push(at)
    }
  }
  if (offsets === undefined || offsets.length === 0) return
  found.set(node, offsets)
  if (early && earlyFinal && !opensNothing(value, offsets)) earlyFinal = false
}

/**
 * Whether `value`, which holds no backslash, spelled with a backslash before each offset of `asked`, holds no mark of
 * a pair rule that can open a pair: `validPair` asks the opener to be unescaped and the character behind it to be
 * neither an edge space nor the first character of the mark. An inserted backslash there counts as able to open.
 */
function opensNothing(value: string, asked: readonly number[]): boolean {
  const escaped = new Set(asked)
  for (const [mark] of PAIR_RULES) {
    for (let at = value.indexOf(mark); at >= 0; at = value.indexOf(mark, at + 1)) {
      // An escaped mark opens nothing, and one with a backslash inside is no mark in the spelling.
      if (escaped.has(at) || (mark.length === 2 && escaped.has(at + 1))) continue
      const next = at + mark.length
      if (next >= value.length || (!escaped.has(next) && (value[next] === mark[0] || isEdgeSpaceAt(value, next)))) continue
      return false
    }
  }
  return true
}

function testChildren(children: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>, found: Asked,
  early = false): void {
  const only = children.length === 1 ? children[0] : undefined
  if (only?.type === 'text' && !only.value.includes(ESCAPE_MARK) && !escapes.has(only)) {
    testPlainText(only, found, early)
    return
  }
  if (early) {
    const before = found.size
    testRuns(children, escapes, found)
    if (found.size > before) earlyFinal = false
    return
  }
  testRuns(children, escapes, found)
}

/** Only spelling characters that affect a bare highlight pair need to cross an inline node boundary. */
export function pairBoundary(node: Node): readonly [string, string] {
  if (node.type === 'autolink') return [ANGLE_OPEN, braceBlock(node) === '' ? ANGLE_CLOSE : CLOSE_BRACE]
  if (node.type === 'xref') return [ANGLE_OPEN, ANGLE_CLOSE]
  if (node.type === 'image' || node.type === 'literal_inline') return [IMAGE_PREFIX, '']
  if (node.type === 'smart_punctuation') return [node.source[0] ?? '', node.source.at(-1) ?? '']
  if (node.type === 'citation_group') return [node.raw[0] ?? '', braceBlock(node) === '' ? node.raw.at(-1) ?? '' : CLOSE_BRACE]
  return ['', '']
}

function testRuns(children: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>, found: Asked, edge = ''): void {
  let run = newRun()
  let before = edge
  for (const child of children) {
    if (child.type === 'text') spell(run, child, escapes)
    else if (child.type === 'soft_break') softBreak(run)
    else {
      const [first, last] = pairBoundary(child)
      testRun(run, found, before, first)
      run = newRun()
      before = last
    }
  }
  testRun(run, found, before, edge)
}

/** Leaves out of `found` what `escapes` already holds. */
function dropEscaped(found: Asked, escapes: ReadonlyMap<TextNode, readonly number[]>): void {
  for (const [node, offsets] of found) {
    if (!escapes.has(node)) continue
    const kept = offsets.filter((at) => !escapedAt(escapes, node, at))
    if (kept.length === 0) found.delete(node)
    else found.set(node, kept)
  }
}

// C2-B-120 gives the title a text position only when its spelling is
// unchanged by unquoting. All requests against that spelling are simultaneous.
function positionedTitle(title: readonly Inline[], escapes: ReadonlyMap<TextNode, readonly number[]>): boolean {
  let value = ''
  for (const part of title) {
    if (part.type !== 'text' || escapes.get(part)?.length) return false
    value += part.value
  }
  return quoted(value).length === value.length + 2
}

export function writesFallback(node: InlineExtensionNode): boolean {
  return node.source === undefined && node.name.includes('.')
}

/** Whether `node` is an empty text, or small caps, a pair or the written fallback of an extension around nothing else. */
export function holdsNothing(node: Node): boolean {
  if (node.type === 'text') return node.value === ''
  if (node.type === 'ruby') return node.pairs.length === 0
  if (node.type === 'inline_extension') return writesFallback(node) && (node.fallback ?? node.children).every(holdsNothing)
  return node.type === 'small_caps' ? node.children.every(holdsNothing) : omittedPair(node)
}

/** C2-W-116, C2-W-117: a paired node without content is left out with its attributes, so it emits no boundary. */
export function omittedPair(node: Node): boolean {
  return Object.hasOwn(MARK, node.type) && !startsWritten(node) && childNodes(node).every(holdsNothing)
}

/** The forms that are left out without content. */
const EMPTY_FORMS: ReadonlySet<string> = new Set(['small_caps', ...Object.keys(MARK)])

/** Whether the first leaf below the pair `node` is written: a short test for deeply nested marks. */
function startsWritten(node: Node): boolean {
  let first: Node | undefined = node
  while (first !== undefined) {
    if (first.type === 'inline_extension' && writesFallback(first)) first = (first.fallback ?? first.children)[0]
    else if (EMPTY_FORMS.has(first.type)) first = childNodes(first)[0]
    else break
  }
  if (first === undefined || (first.type === 'ruby' && first.pairs.length === 0)) return false
  return first.type !== 'text' || first.value !== ''
}

/** C2-X-023: a source-less inline fallback continues the surrounding text run. */
export function pairChildren(nodes: readonly Node[]): readonly Node[] {
  if (!nodes.some(node => omittedPair(node) || node.type === 'small_caps' ||
    (node.type === 'inline_extension' && writesFallback(node)))) return nodes
  const result: Node[] = []
  const pending: (Node | { boundary: InlineExtensionNode })[] = [...nodes].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ('boundary' in node) {
      result.push(node.boundary)
      continue
    }
    if (omittedPair(node)) continue
    if (node.type === 'small_caps') pushReversed(pending, node.children)
    else if (node.type !== 'inline_extension' || !writesFallback(node)) result.push(node)
    else {
      if (braceBlock(node) !== '') pending.push({ boundary: node })
      pushReversed(pending, node.fallback ?? node.children)
    }
  }
  return result
}

/** The escapes that the pair rules ask for in `group` under the escapes `escapes` already holds. */
export function pairEscapes(group: readonly Node[], escapes: ReadonlyMap<TextNode, readonly number[]>,
  titles?: Writer['plainTitles']): Asked {
  const found: Asked = new Map()
  const stack: Node[] = [...group]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'highlight') testRuns(pairChildren(node.children), escapes, found, MARK.highlight)
    else if (testsOwnRun(node) && 'children' in node) testChildren(pairChildren(node.children), escapes, found)
    const title = node.type === 'code_block' ? titles?.get(node) ?? node.title : titleOf(node)
    if (title !== undefined && (node.type !== 'code_block' || positionedTitle(title, escapes))) {
      testChildren(pairChildren(title), escapes, found)
    }
    const fallback = emittedFallback(node)
    if (fallback !== undefined) pushReversed(stack, fallback)
    else forEachSlot(node, (nodes, step) => {
      if (step === 'longDescription' || (step === 'title' && node.type === 'code_block')) return
      pushReversed(stack, nodes)
    })
  }
  dropEscaped(found, escapes)
  return found
}

function testsOwnRun(node: Node): boolean {
  return PARENTS.has(node.type) && node.type !== 'small_caps' &&
    (node.type !== 'inline_extension' || !writesFallback(node))
}

function emittedFallback(node: Node): readonly Node[] | undefined {
  if (node.type === 'inline_extension' && writesFallback(node)) return node.fallback ?? node.children
  if (node.type === 'block_extension' && node.source === undefined) return node.fallback
  return undefined
}

/** Nested link-shaped text can make the planner report a false unspellable loss. */
export function hasNestedBracketText(document: DocumentNode): boolean {
  const pending: Node[] = [...document.children]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) continue
    if (node.type === 'text' && node.value.includes(BRACKET_OPEN.repeat(2))) return true
    forEachSlot(node, children => pushAll(pending, children))
  }
  return false
}
