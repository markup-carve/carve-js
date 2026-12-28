// C2-W-088, C2-W-112: where the writer joins, drops or moves a node, the text behind it can read back as a construct
// that the tree does not hold. Such a construct takes a backslash. Only a write with a loss is read here.
import { type Attributes, attributeSink, emptyAttributes } from './ast-attributes.ts'
import { buildSource } from './ast-blocks.ts'
import {
  type BlockExtensionNode, type DocumentNode, forEachSlot, type InlineExtensionNode, type Node, nodeAt, SOURCE_ORDER, SPEC_ORDER,
} from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { pushAll } from './arrays.ts'
import type { Diagnostic } from './diagnostics.ts'
import type { ExtensionSource } from './extensions/types.ts'
import { ByteCursor } from './positions.ts'
import { isAsciiPunctuation } from './unicode.ts'
import {
  attributeKeys, type Construct, constructsOf, CONTEXT, INLINE_TYPES, isReferenceTarget, lettersOf, type Place, pointerOf, referenceKey,
  Reported, shownOf, verbatimKey,
} from './write-live-constructs.ts'
import { openRanges, textMarks } from './write-live-marks.ts'
import { Order, OrderPair } from './write-live-order.ts'
import { TakenLines } from './write-live-taken.ts'
import { sourceForm } from './write-source-places.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, CODE_MARK, ESCAPE_MARK, OPEN_BRACE } from './write-tables.ts'

const DIV_FENCE = ':::'
const CODE_FENCE = CODE_MARK.repeat(3)
const NOTE_MARK = '^'

/** Each round reads the whole source once, so the cost stays linear. */
const ROUNDS = 8

/** How many letters behind a construct still tell it where a loss changes the later ones. */
const NEAR = 2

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
    } else if (!showsNothing(node)) first = undefined
  })
  return runs
}

function showsNothing(node: Node): boolean {
  if (node.type === 'comment') return true
  if (!('children' in node) || node.children.length > 0) return false
  return !isExtension(node) || (node.source === undefined && (node.fallback ?? []).length === 0)
}

function isExtension(node: Node): node is InlineExtensionNode | BlockExtensionNode {
  return node.type === 'inline_extension' || node.type === 'block_extension'
}

/** The only slot of `node` that is written: an extension that has no source gives way to its fallback (C2-A-175, C2-X-023). */
function onlySlot(node: Node, reported: Reported | undefined): string | undefined {
  if (!isExtension(node) || !(reported?.has(node) === true || node.source === undefined)) return undefined
  if (node.type === 'inline_extension' && !node.name.includes('.')) return undefined
  return node.fallback === undefined ? 'children' : 'fallback'
}

/** `raw html` of the key `raw html <b>`, of which a text only spells the format. */
function spellingOf({ key, part }: Construct): string {
  return part === 'raw' ? key.split(' ', 2).join(' ') : key
}

function isSpellable({ part }: Construct): boolean {
  return part === 'attribute' || part === 'raw' || part === 'target'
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
  private readonly open: { place: Place, before: string, found: Construct[], isGone: boolean }[] = []
  /** What is left of a run of texts that can spell a construct, and of the constructs that it spells. */
  private run: string | undefined
  private spelled: Spelled[] = []

  /** Enters the node at `place`, which gives `found`. A line comment takes its first `taken` characters. */
  enter(place: Place, found: Construct[], taken: number): void {
    this.leave(place.above)
    if (place.slot !== undefined) this.order.enterSlot(place.slot)
    const isGone = taken === Infinity
    this.open.push({ place, before: this.tail, found, isGone })
    const { node } = place
    if (!INLINE_TYPES.has(node.type) && !isGone) this.mark(found)
    if (isGone && node.type !== 'text') return
    this.tail = (this.tail + this.show(place, found, taken).slice(-CONTEXT)).slice(-CONTEXT)
  }

  /** Adds what the node at `place` shows, and gives its letters. */
  private show({ node, run }: Place, found: readonly Construct[], taken: number): string {
    if (node.type === 'text') {
      if (run !== '') this.read(run)
      this.skip(node.value.slice(0, taken))
      return this.add(node.value.slice(taken))
    }
    const shown = shownOf(node)
    if (node.type !== 'citation_group') return this.addValue(shown)
    this.read(shown)
    // The writer copies the source of a citation, so what it spells is no text.
    return this.add(shown, found[0])
  }

  /** Leaves each open node below `above`. */
  leave(above: Place | undefined): void {
    for (let last = this.open.at(-1); last !== undefined && last.place !== above; last = this.open.at(-1)) {
      this.open.pop()
      const isInline = INLINE_TYPES.has(last.place.node.type)
      for (const construct of last.found) construct.trail = isInline ? this.tail : last.before
      if (isInline && !last.isGone) this.mark(last.found)
      if (last.place.slot !== undefined) this.order.leaveSlot(last.place.slot)
    }
  }

  /** Attributes stand behind an inline node and before a block. */
  private mark(found: readonly Construct[]): void {
    for (const construct of found) {
      const isText = construct.part === 'attribute' && construct.place.isBlank
      if (isSpellable(construct)) this.order.mark(spellingOf(construct), isText ? undefined : construct)
    }
  }

  /** Adds the value of a node. It keeps all its letters: the writer joins values, and then they spell something else. */
  private addValue(value: string): string {
    let from = 0
    let letters = ''
    for (const { at, keys } of MAY_SPELL.test(value) ? spelledKeys(value) : []) {
      letters += this.addLetters(value.slice(from, at))
      for (const key of keys) this.order.mark(key)
      from = Math.max(from, at)
    }
    return letters + this.addLetters(value.slice(from))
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

  /** Passes `value`, the next part of the run, without what it spells. */
  private skip(value: string): void {
    for (const letter of this.run?.slice(0, value.length) ?? '') if (letter === SPELLED) this.spelled.pop()
    this.run = this.run?.slice(value.length)
  }

  /** Adds `value`, the next part of the run. What it spells belongs to `owner`, or to the text. */
  private add(value: string, owner?: Construct): string {
    if (this.run === undefined) return this.addLetters(value)
    this.run.slice(0, value.length).split(SPELLED).forEach((part, index) => {
      const spelled = index === 0 ? undefined : this.spelled.pop()
      for (const key of spelled?.keys ?? []) this.order.mark(key, owner)
      this.addLetters(part)
    })
    this.run = this.run.slice(value.length)
    return lettersOf(value)
  }

  private addLetters(value: string): string {
    const letters = lettersOf(value)
    this.order.letters += letters
    return letters
  }
}

/** Whether the code or math span at `at` is empty, and no other one stands beside it: the writer joins those. */
function isBlankSpan(nodes: readonly Node[], at: number): boolean {
  const node = nodes[at]
  if ((node?.type !== 'code' && node?.type !== 'math') || node.value !== '') return false
  return nodes[at - 1]?.type !== node.type && nodes[at + 1]?.type !== node.type
}

/** Whether the slot `name` of the node at `place` is written apart from its children, and not as a part of one text. */
function isApart({ node: { type }, isInline }: Place, name: string): boolean {
  return name !== 'children' && !isInline && type !== 'ruby' && type !== 'ruby_pair' && !type.endsWith('_extension')
}

/** What the nodes in the node at `place` have in common. */
function sharedBelow(place: Place, isCopied: boolean): Omit<Place, 'node' | 'run' | 'isBlank'> {
  const { node: { type }, range, isReported, inCell, isInline } = place
  const isCell = type === 'table_cell'
  return {
    range, above: place, isReported, isCopied, isSplit: false,
    inCell: inCell || isCell, isInline: isInline || isCell || type === 'caption',
  }
}

/** The constructs below `root` in document order, and the order of its letters. The source of a tree reads as `read`. */
function constructs(root: DocumentNode, watch?: Watch, reported?: Reported, read?: DocumentNode):
  { all: Construct[], order: Order<Construct> } {
  const all: Construct[] = []
  const starts: number[] = []
  const letters = new Letters()
  const lines = new TakenLines(read)
  const pending: Place[] = [{
    node: root, range: undefined, above: undefined, isCopied: false, inCell: false, isSplit: false,
    isReported: reported?.hasMore === true, run: '', isInline: false, isBlank: false,
  }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const { node, isCopied, inCell } = place
    place.range = node.pos ?? place.range
    place.isReported ||= reported?.has(node) === true
    if (inCell && (node.type === 'hard_break' || node.type === 'soft_break')) markSplit(place)
    const hasSource = !isCopied && watch?.sources.add(place) === true
    const found = constructsOf(place)
    const { order: { letters: { length: start } } } = letters
    letters.enter(place, found, lines.read(place, letters.tail))
    for (const construct of found) {
      all.push(construct)
      starts.push(start)
    }
    const below: Place[] = []
    const shared = sharedBelow(place, isCopied || hasSource)
    const only = onlySlot(node, reported)
    forEachSlot(node, (children, name) => {
      if (children.length === 0 || (only !== undefined && name !== only)) return
      watch?.list(children)
      const runs = runsOf(children)
      const isLosable = place.isReported || reported?.hasField(node, name) === true
      const slot = isApart(place, name) ? letters.order.startSlot(isLosable) : undefined
      children.forEach((child, at) => {
        below.push({ node: child, ...shared, run: runs[at] ?? '', slot, isBlank: isBlankSpan(children, at) })
      })
    }, place.isInline ? SOURCE_ORDER : SPEC_ORDER, root.extensions)
    for (const child of below.reverse()) pending.push(child)
  }
  letters.leave(undefined)
  all.forEach((construct, index) => {
    const start = starts[index] ?? 0
    construct.context = letters.order.letters.slice(start, start + CONTEXT)
  })
  return { all, order: letters.order }
}

/** How often the tree holds each construct. */
class Expected {
  private readonly counts = new Map<string, number>()
  private readonly typed = new Set<string>()
  /** How often the nodes of the tree point at each thing. */
  private readonly pointers = new Map<string, number>()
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

  constructor(document: DocumentNode, { texts, reported }: Losses, spelling: BlockSpelling, read: DocumentNode) {
    this.lost = texts.join('\n')
    this.spelling = spelling
    const { sources, order } = this.add(document, reported, read)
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
  private add(root: DocumentNode, reported?: Reported, read?: DocumentNode): { sources: string[], order: Order<Construct> } {
    const sources = new CopiedSources(this.spelling)
    const { all, order } = constructs(root, { list: (nodes) => { this.quote(nodes) }, sources }, reported, read)
    for (const construct of all) {
      const { key, part, node, place, context, trail } = construct
      const pointer = pointerOf(construct)
      if (pointer !== undefined) this.pointers.set(pointer, (this.pointers.get(pointer) ?? 0) + 1)
      this.counts.set(key, this.count(key) + 1)
      if (part === 'code') this.codeEnds.add(trail)
      this.typed.add(`${node.type} ${key}`)
      this.hasFootnote ||= node.type === 'footnote'
      this.contexts.add(`${context} ${key}`).add(`${context.slice(0, NEAR)} ${key}`)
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

  /** The constructs of `read` that the tree does not hold, how many of the tree `read` lacks, and whether a link is one of them. */
  compare({ all: read, order }: { all: readonly Construct[], order: Order<Construct> }):
    { live: Construct[], missing: number, lacksPointer: boolean } {
    const byKey = new Map<string, Construct[]>()
    for (const construct of read) {
      if (isReferenceTarget(construct)) continue
      // Its target acts on the page, and that one is not counted.
      construct.active ||= this.isDefined(construct)
      const same = byKey.get(construct.key)
      if (same === undefined) byKey.set(construct.key, [construct])
      else same.push(construct)
    }
    this.codeBlocks ??= byKey.get('code_block')?.length ?? 0
    let missing = 0
    for (const [key, wanted] of this.counts) missing += Math.max(0, wanted - (byKey.get(key)?.length ?? 0))
    const orders = new OrderPair(this.order, order)
    const isTarget = ([, [first]]: [string, Construct[]]): boolean => first?.part === 'target'
    const targets = [...byKey].filter(isTarget)
    const live = targets.flatMap(([key, found]) => this.surplus(key, found, orders))
    const isHeld = this.heldNodes(read, new Set(live))
    for (const entry of byKey) if (!isTarget(entry)) pushAll(live, this.surplus(...entry, orders, isHeld))
    return { live, missing, lacksPointer: this.lacksPointer(read) }
  }

  /** Whether fewer links or images of `read` than of the tree point at something. */
  private lacksPointer(read: readonly Construct[]): boolean {
    const found = new Map<string, number>()
    for (const construct of read) {
      const pointer = pointerOf(construct)
      if (pointer !== undefined) found.set(pointer, (found.get(pointer) ?? 0) + 1)
    }
    return [...this.pointers].some(([pointer, count]) => (found.get(pointer) ?? 0) < count)
  }

  /** Whether `construct` is a reference to a definition of the tree. One without a definition is shown as text. */
  private isDefined(construct: Construct): boolean {
    const key = referenceKey(construct)
    return key !== undefined && this.count(verbatimKey('link_reference_definition', key.toLowerCase())) > 0
  }

  /** For each node of `read` that points at something, whether it is one that the tree holds. Those in `live` come last. */
  private heldNodes(read: readonly Construct[], live: ReadonlySet<Construct>): Map<Node, boolean> {
    const groups = new Map<string, Construct[][]>()
    for (const construct of read) {
      const pointer = pointerOf(construct)
      if (pointer === undefined) continue
      const ranks = groups.get(pointer) ?? [[], [], [], []]
      groups.set(pointer, ranks)
      ranks[live.has(construct) ? 3 : this.distance(construct)]?.push(construct)
    }
    return new Map([...groups].flatMap(([pointer, ranks]) =>
      ranks.flat().map(({ node }, at): [Node, boolean] => [node, at < (this.pointers.get(pointer) ?? 0)])))
  }

  /** 0 where the tree holds `construct` before the same letters, 1 where only the first ones are the same, else 2. */
  private distance({ context, key }: Construct): number {
    if (this.contexts.has(`${context} ${key}`)) return 0
    return this.contexts.has(`${context.slice(0, NEAR)} ${key}`) ? 1 : 2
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

  /** The constructs of `found` that the tree does not hold. `isHeld` tells it of the nodes that point at something. */
  private surplus(
    key: string, found: readonly Construct[], orders: OrderPair<Construct>, isHeld?: ReadonlyMap<Node, boolean>): readonly Construct[] {
    const wanted = this.allowed(key)
    if (wanted === 0) return found
    const spelled = this.spelledOf(found, orders)
    if (spelled.length > 0) return spelled
    // The tree can have lost another node of the type, and then a reference that a text spells stands in its place.
    if (found.length <= wanted) return found.filter((construct) => this.isDefined(construct) && isHeld?.get(construct.node) === false)
    // The same construct stands in the tree too: the one at another type of node is the new one, else the one with another
    // target, else the one before other letters, else the last one.
    const elsewhere = found.filter(({ node }) => !this.typed.has(`${node.type} ${key}`))
    if (elsewhere.length > 0) return elsewhere
    const rank = (construct: Construct): number => {
      const isTargetHeld = isHeld?.get(construct.node)
      if (isTargetHeld === false) return 4
      const distance = this.distance(construct)
      return distance === 0 ? 0 : isTargetHeld === true ? 1 : distance + 1
    }
    return [0, 1, 2, 3, 4].flatMap((wantedRank) => found.filter((construct) => rank(construct) === wantedRank)).slice(wanted)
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
    // What starts a block is its own; the block at its end belongs to its last inline node.
    for (const key of keys) if (at === start || !places.has(key)) places.set(key, [at])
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
  /** Whether it lacks a link or an image of the tree. */
  lacksPointer: boolean
  read: DocumentNode
}

function readingOf(source: string, expected: Expected, read = buildSource(source, true).document): Reading {
  const { live: found, missing, lacksPointer } = expected.compare(constructs(read))
  const cursor = new ByteCursor(source)
  const live = found.filter((construct) => {
    const { active, range } = construct
    if (!expected.comesFromText(construct)) return false
    return active || range === undefined
      || !expected.isReported(construct, source.slice(cursor.stringOffset(range.startOffset), cursor.stringOffset(range.endOffset)))
  })
  return { source, live, active: live.filter(({ active }) => active).length, missing, lacksPointer, read }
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

/** Where the constructs of `live` take a backslash. */
function livePlaces(source: string, live: readonly Construct[], expected: Expected, mark: LinkMark): number[] {
  const cursor = new ByteCursor(source)
  const onHosts = new Map<Node['pos'], Places>()
  const inRows = new Map<Node['pos'], Places>()
  return live.flatMap((construct): readonly number[] => {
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
}

function escapedReading(source: string, live: readonly Construct[], expected: Expected, mark: LinkMark): Reading | undefined {
  const offsets = livePlaces(source, live, expected, mark)
  return offsets.length === 0 ? undefined : readingOf(withBackslashes(source, offsets), expected)
}

/**
 * `best`, or a safer way that escapes only what does not act on the page: a reference without a definition can take in the
 * start of a link of the tree, which is back once that one is escaped.
 */
function withoutUndefined(
  { source, live }: Pick<Reading, 'source' | 'live'>, expected: Expected, marks: readonly LinkMark[], best?: Reading): Reading | undefined {
  const inactive = live.filter((construct) => !construct.active)
  if (inactive.length === 0 || inactive.length === live.length) return best
  let safest = best
  for (const mark of marks) {
    const next = escapedReading(source, inactive, expected, mark)
    // One that leaves something live leads the next rounds to escape that link. One that lacks a link can have escaped it.
    if (next?.live.length !== 0 || next.lacksPointer) continue
    if (safest === undefined || isSafer(next, safest)) safest = next
  }
  return safest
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
  return withoutUndefined({ source, live }, expected, marks, best)
}

/**
 * `reading` with a backslash at each opener that a text holds in the paragraphs of its live constructs: brackets that
 * nest deeper than a parse reads only show once those above them are escaped. The openers of what the tree holds stay.
 */
function blanketReading({ source, live, read }: Reading, expected: Expected): Reading | undefined {
  const cursor = new ByteCursor(source)
  const starts = live.flatMap(({ range }) => range !== undefined ? [cursor.stringOffset(range.startOffset)] : [])
  const marks = textMarks(source, read, new Set(live.map(({ node }) => node)), starts, cursor)
  // The `[` behind an escaped `^` could still open a footnote reference.
  const openers = livePlaces(source, live, expected, 'open').map((at) => source.startsWith('^[', at) ? at + 1 : at)
  const offsets = [...marks, ...openers]
  return offsets.length === 0 ? undefined : readingOf(withBackslashes(source, offsets), expected)
}

/** An escaped construct can uncover another one, so a round that gains nothing is followed by one more. */
function repeated(first: Reading, next: (reading: Reading) => Reading | undefined): Reading {
  let best = first
  let reading: Reading | undefined = first
  for (let round = 0, idle = 0; round < ROUNDS && idle < 2 && reading !== undefined && best.live.length > 0; round++) {
    reading = next(reading)
    if (reading !== undefined && isSafer(reading, best)) {
      best = reading
      idle = 0
    } else idle++
  }
  return best
}

function safestReading(first: Reading, expected: Expected): Reading {
  const best = repeated(first, (reading) => nextReading(reading, expected))
  return repeated(best, (reading) => blanketReading(reading, expected))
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

/** What a write reports as lost. */
export interface Losses {
  /** The value or the key of each node with a report. */
  texts: readonly string[]
  reported: Reported
}

/** The nearest node of `path` with the rest of the path behind it. */
function hostAt(document: DocumentNode, path: string): [Node, string] {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    const node = nodeAt(document, path.slice(0, end))
    if (node !== null) return [node, path.slice(end + 1)]
  }
  return [document, path.slice(1)]
}

function lossesOf(document: DocumentNode, diagnostics: readonly Diagnostic[], hasMore: boolean): Losses {
  const reported = new Reported(hasMore)
  const texts = diagnostics.flatMap(({ path }) => {
    if (path === undefined) return []
    const [node, step] = hostAt(document, path)
    reported.add(node, step === '' ? undefined : step)
    return step === '' || step === 'value' ? lostText(node, step === '' ? null : step) : []
  })
  return { texts, reported }
}

/**
 * `source` with a backslash where a text or value reads back as a construct that `document` does not hold. `losses` is
 * what the write reports.
 */
export function escapeLiveText(document: DocumentNode, source: string, losses: Losses, spelling: BlockSpelling): string {
  return withoutLive(document, source, losses, spelling).source
}

function withoutLive(document: DocumentNode, source: string, losses: Losses, spelling: BlockSpelling): Reading {
  const read = buildSource(source, true).document
  const expected = new Expected(document, losses, spelling, read)
  return safestReading(readingOf(source, expected, read), expected)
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
  document: DocumentNode, written: Write, spelling: BlockSpelling): Write & { read?: DocumentNode } {
  const { output, stats } = written
  const hasMore = (stats.droppedLosses ?? 0) > 0
  if (output.diagnostics.length === 0 && !hasMore) return written
  const { source, read } = withoutLive(document, output.source, lossesOf(document, output.diagnostics, hasMore), spelling)
  return source === output.source ? { ...written, read } : { ...written, output: { ...output, source }, read }
}
