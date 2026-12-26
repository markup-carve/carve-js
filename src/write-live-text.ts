// C2-W-088, C2-W-112: where the writer joins, drops or moves a node, the text behind it can read back as a construct
// that the tree does not hold. Such a construct takes a backslash. Only a write with a loss is read here.
import { type Attributes, attributeSink, emptyAttributes } from './ast-attributes.ts'
import { buildSource } from './ast-blocks.ts'
import { type DocumentNode, forEachSlot, type Node, nodeAt } from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { ExtensionSource } from './extensions/types.ts'
import { ByteCursor } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { sourceForm } from './write-source-places.ts'
import { BRACKET_OPEN, CODE_MARK, ESCAPE_MARK, OPEN_BRACE } from './write-tables.ts'

const DIV_FENCE = ':::'
const CODE_FENCE = CODE_MARK.repeat(3)
const NOTE_MARK = '^'

/** Each round reads the whole source once, so the cost stays linear. */
const ROUNDS = 8

/** How many letters tell two equal constructs apart. */
const CONTEXT = 8

/** Types that give no construct of their own: text, breaks, the parts of a construct, and what the parse derives. */
const PLAIN: ReadonlySet<string> = new Set([
  'document', 'paragraph', 'text', 'soft_break', 'hard_break', 'non_breaking_space', 'smart_punctuation', 'comment', 'abbreviation',
  'cell_paragraph', 'line', 'list', 'definition_list', 'definition_term', 'table_head', 'table_body', 'table_foot', 'table_row',
  'table_cell', 'table_column', 'caption', 'caption_number', 'citation', 'ruby_pair', 'section', 'small_caps', 'ruby',
])

/** Types that act on the page or take content over: they weigh more than an element that only shows text. */
const ACTIVE: ReadonlySet<string> = new Set([
  'raw_block', 'include', 'directive', 'snippet_use', 'snippet_definition', 'frontmatter', 'link_reference_definition',
  'admonition', 'div', 'footnote', 'abbreviation_def',
])

/** The fields that name an active node. */
const NAMES: ReadonlySet<string> = new Set(['name', 'path', 'kind', 'href', 'key'])

type Part = 'attribute' | 'raw' | 'code' | 'target' | 'node'

/** One thing the parse gave a meaning: an attribute, a raw value, a target, or a node of a type. */
interface Construct {
  key: string
  part: Part
  active: boolean
  node: Node
  /** The nearest range around the node: its own, or that of a node above it (C2-A-158). */
  range: Node['pos']
  place: Place
  /** The first letters at and behind the node, which tell equal constructs apart. */
  context: string
}

/** A node on the walk. */
interface Place {
  node: Node
  range: Node['pos']
  above: Place | undefined
  isCopied: boolean
  /** Whether a cell holds the node, and a break below it can split it over two lines of the row (C2-W-098). */
  inCell: boolean
  isSplit: boolean
}

/** The attributes of `node`, one key each. */
function attributeKeys({ attrs, lang }: Pick<Node, 'attrs' | 'lang'>): string[] {
  const keys = (attrs?.classes ?? []).flatMap((name) => name.split(/\s+/u).map((part) => `.${part}`))
  // C2-W-050: a line feed is written as a space.
  if (attrs?.id !== undefined) keys.push(`#${attrs.id.replaceAll('\n', ' ')}`)
  for (const [key, value] of attrs?.keyValues ?? []) keys.push(verbatimKey(`${key}=`, value))
  if (lang !== undefined) keys.push(`:${lang}`)
  return keys
}

/** A verbatim value without what a line end or a blank line changes in it. */
function verbatimKey(kind: string, value: string): string {
  return `${kind} ${value.replaceAll(/\s+/gu, '')}`
}

/** The key of a target. A reference that is not resolved has none, an image without a source an empty one. */
function targetKey(node: Node): string | undefined {
  if (node.type === 'image') return node.src === undefined && node.key !== undefined ? undefined : verbatimKey('image', node.src ?? '')
  if (node.type !== 'link' && node.type !== 'autolink' && node.type !== 'link_reference_definition') return undefined
  return node.href === undefined ? undefined : verbatimKey('target', node.href)
}

/** What tells an active node from another one of its type. */
function nameOf(node: Node): string {
  for (const [field, value] of Object.entries(node)) if (NAMES.has(field) && typeof value === 'string') return value.toLowerCase()
  return ''
}

/** The constructs of `node` alone. */
function constructsOf(place: Place): Construct[] {
  const { node, range } = place
  const base = { node, range, place, context: '' }
  const found: Construct[] = attributeKeys(node).map((key) => ({ key, part: 'attribute', active: true, ...base }))
  const target = targetKey(node)
  if (target !== undefined) found.push({ key: target, part: 'target', active: true, ...base })
  if (node.type === 'raw_inline' || node.type === 'raw_block') {
    found.push({ key: verbatimKey(`raw ${node.format}`, node.value), part: 'raw', active: true, ...base })
  }
  if (node.type === 'code') found.push({ key: verbatimKey('code', node.value), part: 'code', active: false, ...base })
  else if (node.type !== 'raw_inline' && !PLAIN.has(node.type)) {
    const active = ACTIVE.has(node.type) || node.type.endsWith('_extension')
    found.push({ ...base, key: active ? verbatimKey(node.type, nameOf(node)) : node.type, part: 'node', active })
  }
  return found
}

/** The block source form of an extension, passed in because its module imports the writer. */
type BlockSpelling = (source: ExtensionSource) => string | null

/** The authored source that the writer copies for `node`: it can hold constructs that no node of the tree stands for. */
function copiedSource(node: Node, spelling: BlockSpelling): string | null {
  if (node.type === 'citation_group') return node.raw
  if ((node.type !== 'inline_extension' && node.type !== 'block_extension') || node.source === undefined) return null
  return node.source.form === 'inline' ? sourceForm(node.source) : spelling(node.source)
}

/** The sources that the writer copies for nodes of a tree. Those of inline neighbors read as one. */
class CopiedSources {
  readonly all: string[] = []
  private last: Place | undefined
  private readonly spelling: BlockSpelling

  constructor(spelling: BlockSpelling) {
    this.spelling = spelling
  }

  /** Adds the source of the node at `place`, if it has one. */
  add(place: Place): boolean {
    const source = copiedSource(place.node, this.spelling)
    const isJoined = this.last !== undefined && this.last.above === place.above && place.node.type !== 'block_extension'
    this.last = source === null || place.node.type === 'block_extension' ? undefined : place
    if (source === null) return false
    if (isJoined) this.all.push((this.all.pop() ?? '') + source)
    else this.all.push(source)
    return true
  }
}

function markSplit(place: Place): void {
  for (let above = place.above; above?.inCell === true && !above.isSplit; above = above.above) above.isSplit = true
}

/** What a walk of the written tree also gives. */
interface Watch {
  list: (nodes: readonly Node[]) => void
  sources: CopiedSources
}

/** The constructs below `root` in document order. */
function constructs(root: DocumentNode, watch?: Watch): Construct[] {
  const found: Construct[] = []
  const starts: number[] = []
  let letters = ''
  const pending: Place[] = [{ node: root, range: undefined, above: undefined, isCopied: false, inCell: false, isSplit: false }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const { node, isCopied, inCell } = place
    place.range = node.pos ?? place.range
    if (inCell && (node.type === 'hard_break' || node.type === 'soft_break')) markSplit(place)
    const hasSource = !isCopied && watch !== undefined && watch.sources.add(place)
    for (const construct of constructsOf(place)) {
      found.push(construct)
      starts.push(letters.length)
    }
    if ('value' in node) letters += String(node.value).replaceAll(/[^\p{L}\p{N}]+/gu, '')
    const below: Place[] = []
    const shared = { range: place.range, above: place, isCopied: isCopied || hasSource, inCell: inCell || node.type === 'table_cell' }
    forEachSlot(node, (children) => {
      watch?.list(children)
      for (const child of children) below.push({ node: child, ...shared, isSplit: false })
    }, undefined, root.extensions)
    for (const child of below.reverse()) pending.push(child)
  }
  found.forEach((construct, index) => {
    const start = starts[index] ?? 0
    construct.context = letters.slice(start, start + CONTEXT)
  })
  return found
}

/** Whether `construct` is the target of a reference, which its definition gives. */
function isReferenceTarget({ part, node }: Construct): boolean {
  return part === 'target' && (node.type === 'link' || node.type === 'image') && node.key !== undefined
}

/** How often the tree holds each construct. */
class Expected {
  private readonly counts = new Map<string, number>()
  private readonly typed = new Set<string>()
  private readonly contexts = new Set<string>()
  /** The code spans that the texts would read as. */
  private readonly quoted = new Set<string>()
  private fenced = false
  /** Whether a text holds a code fence, and whether a value of several lines does, as a math span or a data cell. */
  private readonly codeFence = { text: false, value: false }
  private noted = false
  private hasFootnote = false
  /** How many code blocks the first source reads as. */
  private codeBlocks: number | undefined
  /** The constructs that the writer can write twice. */
  private readonly split = new Set<string>()

  private readonly reported = new Map<string, boolean>()
  private readonly lost: string
  private readonly spelling: BlockSpelling

  /** `lost` holds the texts of the tree that the write reports. What they read as is part of that report. */
  constructor(document: DocumentNode, lost: string, spelling: BlockSpelling) {
    this.lost = lost
    this.spelling = spelling
    for (const source of this.add(document)) this.add(buildSource(source, false).document)
  }

  /** Adds what `root` holds, and gives the sources that the writer copies for its nodes. */
  private add(root: DocumentNode): string[] {
    const sources = new CopiedSources(this.spelling)
    for (const { key, node, place, context } of constructs(root, { list: (nodes) => { this.quote(nodes) }, sources })) {
      this.counts.set(key, this.count(key) + 1)
      this.typed.add(`${node.type} ${key}`)
      this.hasFootnote ||= node.type === 'footnote'
      this.contexts.add(`${context} ${key}`)
      if (place.isSplit) this.split.add(key)
    }
    return sources.all
  }

  /** Notes what stands between two backtick runs of one length in the texts of `nodes`, and which marks they hold. */
  private quote(nodes: readonly Node[]): void {
    const text = nodes.map((node) => node.type === 'text' ? node.value : '').join('')
    const values = nodes.map((node) => node.type !== 'text' && 'value' in node ? String(node.value) : '')
    this.fenced ||= [text, ...values].some((value) => value.includes(DIV_FENCE))
    this.noted ||= text.includes(NOTE_MARK)
    if (text.includes(CODE_FENCE)) this.codeFence[text.includes('\n') ? 'value' : 'text'] = true
    this.codeFence.value ||= values.some((value) => value.includes(CODE_FENCE))
    if (!text.includes(CODE_MARK)) return
    const parts = text.split(/(`+)/u)
    for (let at = 1; at + 2 < parts.length; at += 2) {
      if (parts[at] === parts[at + 2]) this.quoted.add(verbatimKey('code', parts[at + 1] ?? ''))
    }
  }

  count(key: string): number {
    return this.counts.get(key) ?? 0
  }

  /**
   * Whether a backslash can take `construct` back. A code span with another value is mostly one that the writer joined,
   * a div can stand at a fence of the writer, and a reference where a footnote lost its body.
   */
  comesFromText({ key, part, node, place }: Construct): boolean {
    if (place.inCell && this.split.has(key)) return false
    if (part === 'code') return this.quoted.has(key)
    if (node.type === 'div') return part !== 'node' || this.fenced
    return node.type !== 'footnote_ref' || part !== 'node' || this.noted || !this.hasFootnote
  }

  /** Whether the element at `spelling` is known: it stands in a reported text, or in the place of a node with its attributes. */
  isReported({ node }: Construct, spelling: string): boolean {
    if (attributeKeys(node).some((key) => this.counts.has(key))) return true
    const text = unescaped(spelling)
    const isReported = this.reported.get(text) ?? this.lost.includes(text)
    this.reported.set(text, isReported)
    return isReported
  }

  /** The constructs of `read` that the tree does not hold, and how many of the tree `read` lacks. */
  compare(read: readonly Construct[]): { live: Construct[], missing: number } {
    const byKey = new Map<string, Construct[]>()
    for (const construct of read) {
      if (isReferenceTarget(construct)) continue
      const same = byKey.get(construct.key)
      if (same === undefined) byKey.set(construct.key, [construct])
      else same.push(construct)
    }
    this.codeBlocks ??= byKey.get('code_block')?.length ?? 0
    let missing = 0
    for (const [key, wanted] of this.counts) missing += Math.max(0, wanted - (byKey.get(key)?.length ?? 0))
    return { live: [...byKey].flatMap(([key, found]) => this.surplus(key, found)), missing }
  }

  /** How many constructs of `key` can stay. A fence in a math span gives a code block that stays; an escape gives none. */
  private allowed(key: string): number {
    const isFenced = key === 'code_block' && this.codeFence.value && !this.codeFence.text
    return Math.max(this.count(key), isFenced ? this.codeBlocks ?? 0 : 0)
  }

  private surplus(key: string, found: readonly Construct[]): readonly Construct[] {
    const wanted = this.allowed(key)
    if (found.length <= wanted) return []
    if (wanted === 0) return found
    // The same construct stands in the tree too: the one at another type of node is the new one, else the one before other
    // letters, else the last one.
    const elsewhere = found.filter(({ node }) => !this.typed.has(`${node.type} ${key}`))
    if (elsewhere.length > 0) return elsewhere
    const isKnown = ({ context }: Construct): boolean => this.contexts.has(`${context} ${key}`)
    return [...found.filter(isKnown), ...found.filter((construct) => !isKnown(construct))].slice(wanted)
  }
}

function sinkKeys({ id, classes, keyValues, lang }: Attributes): string[] {
  return attributeKeys({ attrs: { classes, keyValues, ...(id === null ? {} : { id }) }, ...(lang === null ? {} : { lang }) })
}

interface AttributeBlock {
  at: number
  end: number
  keys: string[]
}

function attributeBlocks(source: string, from: number, to: number): AttributeBlock[] {
  const memo = emptyMemo()
  const blocks: AttributeBlock[] = []
  for (let at = source.indexOf(OPEN_BRACE, from); at >= 0 && at < to;) {
    const attributes = emptyAttributes()
    const end = readAttributeBlock(source, at, to, memo, attributeSink(attributes))
    if (end > 0) blocks.push({ at, end, keys: sinkKeys(attributes) })
    at = source.indexOf(OPEN_BRACE, end > 0 ? end : at + 1)
  }
  return blocks
}

/** A construct of the parse with its place in the source, as string offsets. */
interface Placed {
  construct: Construct
  start: number
  end: number
}

function inside(at: number, { start, end }: Placed): number[] {
  return at >= start && at < end ? [at] : []
}

type Places = Map<string, readonly number[]>

function addPlace(places: Map<string, number[]>, key: string, at: number): void {
  const known = places.get(key)
  if (known === undefined) places.set(key, [at])
  else known.push(at)
}

/** Where each attribute of a host stands: in the blocks at its end, else in the first block that holds it (an attribute line). */
function attributePlaces(source: string, start: number, end: number): Places {
  const places = new Map<string, number[]>()
  const blocks = attributeBlocks(source, start, end)
  let from = end
  for (const block of [...blocks].reverse()) {
    if (block.end !== from) break
    for (const key of block.keys) addPlace(places, key, block.at)
    from = block.at
  }
  for (const { at, keys } of blocks) {
    if (at >= from) break
    for (const key of keys) if (!places.has(key)) places.set(key, [at])
  }
  return places
}

/**
 * What takes the backslash in a link or an image: the opening bracket, the closing one where the opening one belongs to a
 * node of the tree, or the `!` of an image where the rest is a link of the tree.
 */
type LinkMark = 'open' | 'close' | 'bang'

function linkPlaces(source: string, placed: Placed, mark: LinkMark): number[] {
  if (mark === 'bang' && placed.construct.node.type === 'image') return [placed.start]
  const text = source.slice(placed.start, placed.end + 1)
  const at = mark === 'close' ? Math.max(text.lastIndexOf(']('), text.lastIndexOf('][')) : text.indexOf(BRACKET_OPEN)
  return at < 0 ? [] : inside(placed.start + at, placed)
}

/** The first character of the construct; an ordered marker takes the backslash at its delimiter. */
function openerPlaces(source: string, { start, end }: Placed): number[] {
  if (isAsciiPunctuation(source.charCodeAt(start))) return [start]
  const marker = /^[0-9A-Za-z]+(?=[.)])/u.exec(source.slice(start, Math.min(end, start + 32)))
  return marker === null ? [] : [start + marker[0].length]
}

/** Where `placed`, which has a range of its own, takes a backslash. */
function placesOf(source: string, placed: Placed, mark: LinkMark): number[] {
  const { part, node } = placed.construct
  if (part === 'raw') return inside(source.lastIndexOf('{=', placed.end - 1), placed)
  return node.type === 'link' || node.type === 'image' ? linkPlaces(source, placed, mark) : openerPlaces(source, placed)
}

interface BacktickRun {
  at: number
  length: number
  closer: BacktickRun | undefined
}

/** The ranges of `source[start, end)` outside its code spans, each with the content of the span before it. */
function openRanges(source: string, start: number, end: number): { from: number, to: number, code: string | null }[] {
  const runs = [...source.slice(start, end).matchAll(/`+/gu)]
    .map(({ index, 0: { length } }): BacktickRun => ({ at: start + index, length, closer: undefined }))
  const nextOfLength = new Map<number, BacktickRun>()
  for (const run of [...runs].reverse()) {
    run.closer = nextOfLength.get(run.length)
    nextOfLength.set(run.length, run)
  }
  const ranges = []
  let from = start
  let code: string | null = null
  for (const { at, length, closer } of runs) {
    if (closer === undefined || at < from || source[at - 1] === ESCAPE_MARK) continue
    ranges.push({ from, to: at, code })
    from = closer.at + length
    code = source.slice(at + length, closer.at).replaceAll('\\|', '|')
  }
  ranges.push({ from, to: end, code })
  return ranges
}

function addTarget(places: Map<string, number[]>, target: string, at: number): void {
  addPlace(places, `target ${target}`, at)
  addPlace(places, `image ${target}`, at)
}

/** Where the constructs of a range take a backslash, by their keys. A node of a joined row has no range of its own (C2-A-158). */
function placesByKey(source: string, start: number, end: number): Places {
  const places = new Map<string, number[]>()
  for (const { from, to, code } of openRanges(source, start, end)) {
    const open = source.slice(from, to)
    const format = code === null ? null : /^\{=([^}\s]+)\}/u.exec(open)
    if (code !== null && format !== null) addPlace(places, verbatimKey(`raw ${format[1] ?? ''}`, code), from)
    for (const { at, keys } of attributeBlocks(source, from, to)) for (const key of keys) addPlace(places, key, at)
    for (const link of open.matchAll(/\]\(([^)\s]*)/gu)) addTarget(places, link[1] ?? '', from + link.index)
  }
  return places
}

function withBackslashes(source: string, places: readonly number[]): string {
  let out = ''
  let from = 0
  for (const at of [...new Set(places)].sort((a, b) => a - b)) {
    out += `${source.slice(from, at)}${ESCAPE_MARK}`
    from = at
  }
  return out + source.slice(from)
}

/** A source with the constructs it gives that the tree does not hold. */
interface Reading {
  source: string
  live: readonly Construct[]
  /** How many of them act on the page. */
  active: number
  /** How many constructs of the tree it does not give. */
  missing: number
}

function readingOf(source: string, expected: Expected): Reading {
  const { live: found, missing } = expected.compare(constructs(buildSource(source, true).document))
  const cursor = new ByteCursor(source)
  const live = found.filter((construct) => {
    const { active, range } = construct
    if (!expected.comesFromText(construct)) return false
    return active || range === undefined
      || !expected.isReported(construct, source.slice(cursor.stringOffset(range.startOffset), cursor.stringOffset(range.endOffset)))
  })
  return { source, live, active: live.filter(({ active }) => active).length, missing }
}

function isSafer(next: Reading, than: Reading): boolean {
  if (next.active !== than.active) return next.active < than.active
  return next.live.length === than.live.length ? next.missing < than.missing : next.live.length < than.live.length
}

function escapedReading(source: string, live: readonly Construct[], expected: Expected, mark: LinkMark): Reading | undefined {
  const cursor = new ByteCursor(source)
  const onHosts = new Map<Node['pos'], Places>()
  const inRows = new Map<Node['pos'], Places>()
  const offsets = live.flatMap((construct): readonly number[] => {
    const { range, node, key, part } = construct
    if (range === undefined) return []
    const start = cursor.stringOffset(range.startOffset)
    const end = cursor.stringOffset(range.endOffset)
    const hasOwnRange = node.pos !== undefined
    if (hasOwnRange && part !== 'attribute') return placesOf(source, { construct, start, end }, mark)
    const known = hasOwnRange ? onHosts : inRows
    const places = known.get(range) ?? (hasOwnRange ? attributePlaces : placesByKey)(source, start, end)
    known.set(range, places)
    const found = (hasOwnRange ? places.get(key) : places.get(key)?.slice(expected.count(key))) ?? []
    // One backslash each: many equal constructs on one host share their places.
    places.delete(key)
    return found
  })
  return offsets.length === 0 ? undefined : readingOf(withBackslashes(source, offsets), expected)
}

/** The safest of the ways to escape `reading`, or undefined where nothing in it takes a backslash. */
function nextReading({ source, live }: Reading, expected: Expected): Reading | undefined {
  const active = live.filter((construct) => construct.active)
  const marks: LinkMark[] = live.some(({ node }) => node.type === 'image') ? ['open', 'close', 'bang'] : ['open', 'close']
  let best: Reading | undefined
  for (const chosen of active.length === live.length ? [live] : [live, active]) {
    for (const mark of marks) {
      const next = escapedReading(source, chosen, expected, mark)
      if (next !== undefined && (best === undefined || isSafer(next, best))) best = next
    }
  }
  return best
}

/**
 * `reading` with a backslash at each opener in the paragraphs of its active constructs: brackets that nest deeper than
 * a parse reads only show once those above them are escaped.
 */
function blanketReading({ source, live }: Reading, expected: Expected): Reading | undefined {
  const cursor = new ByteCursor(source)
  const starts = live.flatMap(({ active, range }) => active && range !== undefined ? [cursor.stringOffset(range.startOffset)] : [])
  const offsets: number[] = []
  let end = 0
  for (const at of starts.sort((a, b) => a - b)) {
    if (at < end) continue
    const start = Math.max(end, source.lastIndexOf('\n\n', at))
    const next = source.indexOf('\n\n', at)
    end = next < 0 ? source.length : next
    for (const { from, to } of openRanges(source, start, end)) {
      for (const { 0: found, index } of source.slice(from, to).matchAll(/\\.|[[{<]/gsu)) if (found.length === 1) offsets.push(from + index)
    }
  }
  return offsets.length === 0 ? undefined : readingOf(withBackslashes(source, offsets), expected)
}

/** An escaped construct can uncover another one, so a round that gains nothing is followed by one more. */
function safestReading(first: Reading, expected: Expected): Reading {
  let best = first
  let reading: Reading | undefined = first
  for (let round = 0, idle = 0; round < ROUNDS && idle < 2 && reading !== undefined && best.live.length > 0; round++) {
    reading = nextReading(reading, expected)
    if (reading !== undefined && isSafer(reading, best)) {
      best = reading
      idle = 0
    } else idle++
  }
  const blanket = best.active === 0 ? undefined : blanketReading(best, expected)
  return blanket !== undefined && isSafer(blanket, best) ? blanket : best
}

/** `value` without the backslashes and blanks that its spelling can add. */
function unescaped(value: string): string {
  return value.replaceAll(/[\\\s]+/gu, '')
}

/** The value, or the key of a node, that each of `diagnostics` reports as lost. */
function lostTexts(document: DocumentNode, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.flatMap(({ path }) => {
    if (path === undefined) return []
    const node = nodeAt(document, path)
    if (node !== null) return 'key' in node && node.key !== undefined ? [unescaped(node.key)] : []
    const host = path.endsWith('/value') ? nodeAt(document, path.slice(0, -'/value'.length)) : null
    return host !== null && 'value' in host ? [unescaped(String(host.value))] : []
  })
}

interface LossyWrite {
  output: { source: string, diagnostics: readonly Diagnostic[] }
  stats: { droppedLosses?: number }
}

/**
 * `written` with a source where no text or value reads back as a construct that `document` does not hold. A write
 * without a loss reads back as its tree and stays as it is.
 */
export function withoutLiveText<Write extends LossyWrite>(
  document: DocumentNode, written: Write, spelling: BlockSpelling): Write {
  const { output, stats } = written
  if (output.diagnostics.length === 0 && (stats.droppedLosses ?? 0) === 0) return written
  const expected = new Expected(document, lostTexts(document, output.diagnostics).join('\n'), spelling)
  const reading = safestReading(readingOf(output.source, expected), expected)
  return reading.source === output.source ? written : { ...written, output: { ...output, source: reading.source } }
}
