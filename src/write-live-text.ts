// C2-W-088, C2-W-112: where the writer joins, drops or moves a node, the text behind it can read back as a construct
// that the tree does not hold. Such a construct takes a backslash. Only a write with a loss is read here.
import { type Attributes, attributeSink, emptyAttributes } from './ast-attributes.ts'
import { buildSource } from './ast-blocks.ts'
import { type DocumentNode, forEachSlot, type Node, nodeAt } from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { ExtensionSource } from './extensions/types.ts'
import { NODE_TABLE } from './ast-validate.ts'
import { ByteCursor } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { Order, OrderPair, type SlotRange } from './write-live-order.ts'
import { sourceForm } from './write-source-places.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, CODE_MARK, ESCAPE_MARK, OPEN_BRACE } from './write-tables.ts'

const INLINE_TYPES: ReadonlySet<string> = new Set(NODE_TABLE.INLINES)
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
  'cell_paragraph', 'line', 'list', 'definition_list', 'table_head', 'table_body', 'table_foot', 'table_row',
  'table_cell', 'table_column', 'caption', 'caption_number', 'citation', 'ruby_pair', 'section', 'small_caps', 'ruby',
])

/** Types that act on the page or take content over: they weigh more than an element that only shows text. */
const ACTIVE: ReadonlySet<string> = new Set([
  'raw_block', 'include', 'directive', 'snippet_use', 'snippet_definition', 'frontmatter', 'link_reference_definition',
  'admonition', 'div', 'footnote', 'abbreviation_def',
])

/** The fields that name an active node. The first one it has counts, whatever the order of its fields. */
const NAMES = ['name', 'path', 'kind', 'key', 'href']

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
  /** The last letters up to where the attributes of the node stand. They lead to the same place in the tree. */
  trail: string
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
  /** The text of the run of texts that the node starts. */
  run: string
  /** The slot that the node stands in, unless it is one of the children. */
  slot?: SlotRange | undefined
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
  const fields = new Map<string, unknown>(Object.entries(node))
  for (const name of NAMES) {
    const value = fields.get(name)
    if (typeof value === 'string') return value.toLowerCase()
  }
  return ''
}

/** The constructs of `node` alone. */
function constructsOf(place: Place): Construct[] {
  const { node, range } = place
  const base = { node, range, place, context: '', trail: '' }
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

/** The texts of `nodes`, joined at the first of each run. What reads as nothing stands in a run too. */
function runsOf(nodes: readonly Node[]): string[] {
  const runs = nodes.map(() => '')
  let first: number | undefined
  nodes.forEach((node, at) => {
    if (node.type === 'text') {
      first ??= at
      runs[first] += node.value
    } else if (node.type !== 'comment' && !('children' in node && node.children.length === 0)) first = undefined
  })
  return runs
}

/** `raw html` of the key `raw html <b>`, of which a text only spells the format. */
function spellingOf({ key, part }: Construct): string {
  return part === 'raw' ? key.split(' ', 2).join(' ') : key
}

function isSpellable({ part }: Construct): boolean {
  return part === 'attribute' || part === 'raw' || part === 'target'
}

function lettersOf(value: string): string {
  return value.replaceAll(/[^\p{L}\p{N}]+/gu, '')
}

/** Stands in a run of texts for a construct that it spells: read as markup it has no letters. */
const SPELLED = '\uE000'

/** What each spelled construct holds. */
const MAY_SPELL = /[<{]|\]\(|`=/u

/** The letters of a tree in document order, and where those of each node start and end. */
class Letters {
  readonly order = new Order<Construct>()
  /** The last letters, kept apart: a slice of a long text that still grows copies all of it. */
  tail = ''
  private readonly open: { place: Place, before: string, found: Construct[] }[] = []
  /** What is left of a run of texts that can spell a construct, and of the constructs that it spells. */
  private run: string | undefined
  private spelled: Spelled[] = []

  /** Enters the node at `place`, which gives `found`. */
  enter(place: Place, found: Construct[]): void {
    this.leave(place.above)
    if (place.slot !== undefined) this.order.enterSlot(place.slot)
    this.open.push({ place, before: this.tail, found })
    const { node } = place
    if (!INLINE_TYPES.has(node.type)) this.mark(found)
    if (node.type !== 'text') {
      const shown = shownOf(node)
      // A run of texts goes on behind a node that shows nothing.
      if (shown !== '') this.read(shown)
      // The writer copies the source of a citation, so what it spells is no text.
      this.add(shown, node.type === 'citation_group' ? found[0] : undefined)
    } else {
      if (place.run !== '') this.read(place.run)
      this.add(node.value)
    }
  }

  /** Leaves each open node below `above`. */
  leave(above: Place | undefined): void {
    for (let last = this.open.at(-1); last !== undefined && last.place !== above; last = this.open.at(-1)) {
      this.open.pop()
      const isInline = INLINE_TYPES.has(last.place.node.type)
      for (const construct of last.found) construct.trail = isInline ? this.tail : last.before
      if (isInline) this.mark(last.found)
      if (last.place.slot !== undefined) this.order.leaveSlot(last.place.slot)
    }
  }

  /** Attributes stand behind an inline node and before a block. */
  private mark(found: readonly Construct[]): void {
    for (const construct of found) if (isSpellable(construct)) this.order.mark(spellingOf(construct), construct)
  }

  /** Reads what `value`, which starts here, spells. */
  private read(value: string): void {
    this.run = undefined
    this.spelled = []
    if (!MAY_SPELL.test(value)) return
    let run = ''
    let from = 0
    for (const spelled of spelledKeys(value)) {
      if (spelled.at < from) {
        this.spelled.at(-1)?.keys.push(...spelled.keys)
        continue
      }
      run += value.slice(from, spelled.at).replaceAll(SPELLED, ' ') + SPELLED.padEnd(spelled.end - spelled.at)
      this.spelled.push(spelled)
      from = spelled.end
    }
    this.run = run + value.slice(from).replaceAll(SPELLED, ' ')
    this.spelled.reverse()
  }

  /** Adds `value`, the next part of the run. What it spells belongs to `owner`, or to the text. */
  private add(value: string, owner?: Construct): void {
    if (this.run === undefined) {
      this.addLetters(value)
      return
    }
    this.run.slice(0, value.length).split(SPELLED).forEach((part, index) => {
      const spelled = index === 0 ? undefined : this.spelled.pop()
      for (const key of spelled?.keys ?? []) this.order.mark(key, owner)
      this.addLetters(part)
    })
    this.run = this.run.slice(value.length)
  }

  private addLetters(value: string): void {
    const letters = lettersOf(value)
    if (letters === '') return
    this.order.letters += letters
    this.tail = (this.tail + letters.slice(-CONTEXT)).slice(-CONTEXT)
  }
}

/** What `node` shows by itself. */
function shownOf(node: Node): string {
  if (node.type === 'citation_group') return node.raw
  if (node.type === 'image') return node.alt ?? ''
  if (node.type === 'mention') return node.target
  if (node.type === 'tag' || node.type === 'symbol') return node.name
  return 'value' in node && node.type !== 'comment' ? String(node.value) : ''
}

/** The constructs below `root` in document order, and the order of its letters. */
function constructs(root: DocumentNode, watch?: Watch): { all: Construct[], order: Order<Construct> } {
  const all: Construct[] = []
  const starts: number[] = []
  const letters = new Letters()
  const pending: Place[] = [{ node: root, range: undefined, above: undefined, isCopied: false, inCell: false, isSplit: false, run: '' }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const { node, isCopied, inCell } = place
    place.range = node.pos ?? place.range
    if (inCell && (node.type === 'hard_break' || node.type === 'soft_break')) markSplit(place)
    const hasSource = !isCopied && watch?.sources.add(place) === true
    const found = constructsOf(place)
    const { order: { letters: { length: start } } } = letters
    letters.enter(place, found)
    for (const construct of found) {
      all.push(construct)
      starts.push(start)
    }
    const below: Place[] = []
    const shared = { range: place.range, above: place, isCopied: isCopied || hasSource, inCell: inCell || node.type === 'table_cell' }
    forEachSlot(node, (children, name) => {
      watch?.list(children)
      const runs = runsOf(children)
      // The writer can spell a slot of an extension as its children.
      const slot = name === 'children' || node.type.endsWith('_extension') ? undefined : letters.order.startSlot()
      children.forEach((child, at) => { below.push({ node: child, ...shared, isSplit: false, run: runs[at] ?? '', slot }) })
    }, undefined, root.extensions)
    for (const child of below.reverse()) pending.push(child)
  }
  letters.leave(undefined)
  all.forEach((construct, index) => {
    const start = starts[index] ?? 0
    construct.context = letters.order.letters.slice(start, start + CONTEXT)
  })
  return { all, order: letters.order }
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
  private readonly order: Order<Construct>
  /** The last letters up to the end of each code span of the tree. */
  private readonly codeEnds = new Set<string>()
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

  private readonly copiedTails = new Set<string>()
  private readonly reported = new Map<string, boolean>()
  /** The values of the tree that the write reports. What they read as is part of that report. */
  private readonly lost: string
  private readonly spelling: BlockSpelling

  constructor(document: DocumentNode, lost: string, spelling: BlockSpelling) {
    this.lost = lost
    this.spelling = spelling
    const { sources, order } = this.add(document)
    this.order = order
    for (const source of sources) {
      this.add(buildSource(source, false).document)
      if (source.endsWith(BRACKET_CLOSE)) this.copiedTails.add(source.slice(source.lastIndexOf(BRACKET_OPEN)))
    }
  }

  /** Whether a copied source ends with the brackets `tail`. */
  isCopiedTail(tail: string): boolean {
    return this.copiedTails.has(tail)
  }

  /** Adds what `root` holds, and gives its order and the sources that the writer copies for its nodes. */
  private add(root: DocumentNode): { sources: string[], order: Order<Construct> } {
    const sources = new CopiedSources(this.spelling)
    const { all, order } = constructs(root, { list: (nodes) => { this.quote(nodes) }, sources })
    for (const { key, part, node, place, context, trail } of all) {
      this.counts.set(key, this.count(key) + 1)
      if (part === 'code') this.codeEnds.add(trail)
      this.typed.add(`${node.type} ${key}`)
      this.hasFootnote ||= node.type === 'footnote'
      this.contexts.add(`${context} ${key}`)
      if (place.isSplit) this.split.add(key)
    }
    return { sources: sources.all, order }
  }

  /** Notes what stands between two backtick runs of one length in the texts of `nodes`, and which marks they hold. */
  private quote(nodes: readonly Node[]): void {
    const text = nodes.map((node) => node.type === 'text' ? node.value : '').join('')
    const values = nodes.map((node) => node.type !== 'text' && 'value' in node ? String(node.value) : '')
    this.fenced ||= [text, ...values].some((value) => value.includes(DIV_FENCE))
    this.noted ||= text.includes(NOTE_MARK)
    this.codeFence.text ||= text.includes(CODE_FENCE)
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
   * Whether a backslash can take `construct` back. A code span that ends where one of the tree ends is that one, or one that
   * the writer joined; with another value it is mostly joined too. A div can stand at a fence of the writer, a term where
   * the writer splits a list, and a reference where a footnote lost its body.
   */
  comesFromText({ key, part, node, place, trail }: Construct): boolean {
    if (place.inCell && this.split.has(key)) return false
    if (part === 'code') return this.quoted.has(key) && !this.codeEnds.has(trail)
    if (node.type === 'definition_term') return part !== 'node' || this.count(key) === 0
    if (node.type === 'div') return part !== 'node' || this.fenced
    return node.type !== 'footnote_ref' || part !== 'node' || this.noted || !this.hasFootnote
  }

  /** Whether the element at `spelling` is known: it stands in a reported value, or in the place of a node with its attributes. */
  isReported({ node }: Construct, spelling: string): boolean {
    if (attributeKeys(node).some((key) => this.counts.has(key))) return true
    const text = unescaped(spelling)
    const isReported = this.reported.get(text) ?? this.lost.includes(text)
    this.reported.set(text, isReported)
    return isReported
  }

  /** The constructs of `read` that the tree does not hold, and how many of the tree `read` lacks. */
  compare({ all: read, order }: { all: readonly Construct[], order: Order<Construct> }): { live: Construct[], missing: number } {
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
    const orders = new OrderPair(this.order, order)
    return { live: [...byKey].flatMap(([key, found]) => this.surplus(key, found, orders)), missing }
  }

  /** How many constructs of `key` can stay. A fence in a math span gives a code block that stays; an escape gives none. */
  private allowed(key: string): number {
    const isFenced = key === 'code_block' && this.codeFence.value && !this.codeFence.text
    return Math.max(this.count(key), isFenced ? this.codeBlocks ?? 0 : 0)
  }

  /** The constructs of `found` that stand where the tree has a text: the node of the tree that holds the same one can be lost. */
  private spelledOf(found: readonly Construct[], orders: OrderPair<Construct>): readonly Construct[] {
    const [first] = found
    if (first === undefined || !isSpellable(first)) return []
    const spelled = orders.atTexts(spellingOf(first), first.part)
    return found.filter((construct) => spelled.has(construct))
  }

  private surplus(key: string, found: readonly Construct[], orders: OrderPair<Construct>): readonly Construct[] {
    const wanted = this.allowed(key)
    if (wanted === 0) return found
    const spelled = this.spelledOf(found, orders)
    if (found.length <= wanted || spelled.length > 0) return spelled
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

/** The attributes, raw formats and targets that `text` can read as, in the order of the text. */
function spelledKeys(text: string): Spelled[] {
  const found = attributeBlocks(text, 0, text.length)
  const add = (kinds: readonly string[], { index: at, 0: { length }, 1: value = '' }: RegExpExecArray): void => {
    found.push({ keys: kinds.map((kind) => `${kind} ${value}`), at, end: at + length })
  }
  for (const match of text.matchAll(/[`{]=([^}\s]+)/gu)) add(['raw'], match)
  for (const match of text.matchAll(/(?:\]\(|<)([^)>\s]*)/gu)) add(['target', 'image'], match)
  return found.sort((a, b) => a.at - b.at)
}

/** Source or text from `at` up to `end` that gives the constructs `keys`. */
interface Spelled {
  at: number
  end: number
  keys: string[]
}

function attributeBlocks(source: string, from: number, to: number): Spelled[] {
  const memo = emptyMemo()
  const blocks: Spelled[] = []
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

function linkPlaces(source: string, placed: Placed, mark: LinkMark, expected: Expected): number[] {
  if (mark === 'bang' && placed.construct.node.type === 'image') return [placed.start]
  const text = source.slice(placed.start, placed.end + 1)
  const close = Math.max(text.lastIndexOf(']('), text.lastIndexOf(']['))
  // The brackets of a copied source stay, so the one behind them takes the backslash.
  const isCopied = close >= 0 && expected.isCopiedTail(text.slice(text.lastIndexOf(BRACKET_OPEN, close), close + 1))
  const at = isCopied ? close + 1 : mark === 'close' ? close : text.indexOf(BRACKET_OPEN)
  return at < 0 ? [] : inside(placed.start + at, placed)
}

/** The first character of the construct; an ordered marker takes the backslash at its delimiter. */
function openerPlaces(source: string, { start, end }: Placed): number[] {
  if (isAsciiPunctuation(source.charCodeAt(start))) return [start]
  const marker = /^[0-9A-Za-z]+(?=[.)])/u.exec(source.slice(start, Math.min(end, start + 32)))
  return marker === null ? [] : [start + marker[0].length]
}

/** Where `placed`, which has a range of its own, takes a backslash. */
function placesOf(source: string, placed: Placed, mark: LinkMark, expected: Expected): number[] {
  const { part, node } = placed.construct
  if (part === 'raw') return inside(source.lastIndexOf('{=', placed.end - 1), placed)
  return node.type === 'link' || node.type === 'image' ? linkPlaces(source, placed, mark, expected) : openerPlaces(source, placed)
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

/**
 * Which of the `places` of one key take a backslash, where the tree holds it `count` times. Of several on one host, the
 * first in the source, which stands last here, can be the attribute of the tree: a next round takes it if it is not.
 */
function escapable(places: readonly number[], isHost: boolean, count: number): readonly number[] {
  if (!isHost) return places.slice(count)
  return count > 0 && places.length > 1 ? places.slice(0, -1) : places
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
    if (hasOwnRange && part !== 'attribute') return placesOf(source, { construct, start, end }, mark, expected)
    const known = hasOwnRange ? onHosts : inRows
    const places = known.get(range) ?? (hasOwnRange ? attributePlaces : placesByKey)(source, start, end)
    known.set(range, places)
    const found = escapable(places.get(key) ?? [], hasOwnRange, expected.count(key))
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
export function unescaped(value: string): string {
  return value.replaceAll(/[\\\s]+/gu, '')
}

/** The key of `node`, or its value, where a report names the node or that field. A text that lost a line feed keeps its escapes. */
export function lostText(node: Node, field: 'value' | null): string[] {
  if (field === null) return 'key' in node && node.key !== undefined ? [unescaped(node.key)] : []
  if (!('value' in node) || (node.type === 'text' && node.value.includes('\n'))) return []
  return [unescaped(String(node.value))]
}

/** The value or the key of a node that each of `diagnostics` reports as lost. */
function lostTexts(document: DocumentNode, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.flatMap(({ path }) => {
    if (path === undefined) return []
    const node = nodeAt(document, path)
    if (node !== null) return lostText(node, null)
    const host = path.endsWith('/value') ? nodeAt(document, path.slice(0, -'/value'.length)) : null
    return host === null ? [] : lostText(host, 'value')
  })
}

/**
 * `source` with a backslash where a text or value reads back as a construct that `document` does not hold. `lost` holds
 * the texts that the write reports.
 */
export function escapeLiveText(document: DocumentNode, source: string, lost: readonly string[], spelling: BlockSpelling): string {
  const expected = new Expected(document, lost.join('\n'), spelling)
  return safestReading(readingOf(source, expected), expected).source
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
  const source = escapeLiveText(document, output.source, lostTexts(document, output.diagnostics), spelling)
  return source === output.source ? written : { ...written, output: { ...output, source } }
}
