// C2-W-117: a text can spell the same as a node of the tree beside it. The letters that the writer writes for the tree,
// beside those of the source, tell which one of them the parse gave as a node (write-live-text.ts).
import { pushAll } from './arrays.ts'
import { childNodes, type CommentNode, type InlineExtensionNode, type LinkNode, type Node } from './ast.ts'
import { ByteCursor } from './positions.ts'
import { type Construct, INLINE_TYPES, isCommentPart, type Place, shownOf, targetKey } from './write-live-constructs.ts'
import { SharedLetters } from './write-live-order.ts'
import { attributesStart } from './write-live-places.ts'
import { holdsNothing, writesFallback } from './write-pairs.ts'

/** All but what the writer keeps as it is: letters, and the percent sign, which tells an empty comment from what is beside it. */
const NOT_KEPT = /[^\p{L}\p{N}%]+/gu

/** A run of letters, or a sign: what is no letter and stands in the source as often as in the tree, but for the marks of the nodes. */
const LETTERS_OR_SIGN = /([\p{L}\p{N}%]+)|[^\s\\>]/gu

/** The kind of all comments: the writer can change the value of one. */
const COMMENT = 'comment'

/**
 * What the construct of an inline node of the tree is at its place in the source. A text that spells the same can stand
 * elsewhere.
 */
function kindOf(construct: Construct): string | undefined {
  const { key, part, node } = construct
  if (isCommentPart(construct)) return COMMENT
  if ((part !== 'node' && part !== 'code') || !INLINE_TYPES.has(node.type)) return undefined
  // A link that a text spells in one of the tree can start at the same letters, but it has another target.
  return 'key' in node && node.key !== undefined ? key : `${key} ${targetKey(node) ?? ''}`
}

/** The percent signs around the value of a comment. */
const COMMENT_MARKS: Record<CommentNode['form'], [before: string, behind: string]> = {
  line: ['%%', ''], block: ['%%%', '%%%'], braced: ['%', '%'],
}

/** A mail address stands without its scheme where the link has a text. */
function autolinkPart({ href, text }: Node & { type: 'autolink' }): string {
  return text === undefined ? href : href.replace(/^mailto:/u, '')
}

function extensionParts(node: InlineExtensionNode): string[] {
  if (writesFallback(node)) return []
  return node.source === undefined ? [node.name] : [node.source.name, node.source.body]
}

/** Types that the source spells by their key. */
const KEYED: ReadonlySet<string> = new Set(['footnote_ref', 'abbreviation', 'xref'])

/** What the source holds for `node` itself in front of the nodes in it. The attributes of a block stand there too. */
export function partsBefore(node: Node): string[] {
  return INLINE_TYPES.has(node.type) ? openingParts(node) : [...attributeParts(node), ...openingParts(node)]
}

function openingParts(node: Node): string[] {
  if (node.type === 'comment') return [COMMENT_MARKS[node.form][0], node.value, COMMENT_MARKS[node.form][1]]
  if (node.type === 'inline_extension') return extensionParts(node)
  if (node.type === 'autolink') return [autolinkPart(node)]
  if (node.type === 'snippet_use') return [node.name]
  if (KEYED.has(node.type) && 'key' in node) return [node.key ?? '']
  if (node.type === 'code_block') return [node.syntax ?? '', node.value]
  if (node.type === 'raw_inline' || node.type === 'raw_block') return [node.value, node.format]
  return [shownOf(node)]
}

/** A link by its own text has no target in the source. */
function linkParts({ key, refForm, href = '', tooltip = '' }: LinkNode): string[] {
  if (key === undefined) return [href, tooltip]
  return refForm === 'collapsed' || refForm === 'shortcut' ? [] : [key]
}

/** Types without an attribute block (C2-I-036, C2-W-117). The one behind an abbreviation reads as text. */
const NO_ATTRIBUTES: ReadonlySet<string> = new Set([
  'citation_group', 'comment', 'hard_break', 'mention', 'non_breaking_space', 'raw_inline', 'ruby', 'small_caps',
  'smart_punctuation', 'soft_break', 'tag', 'text', 'xref',
])

/** The search for content in a pair costs more than the look at the fields, so it comes last. */
function attributeParts(node: Node): string[] {
  const { attrs, lang } = node
  if ((attrs === undefined && lang === undefined) || NO_ATTRIBUTES.has(node.type) || holdsNothing(node)) return []
  if (node.type === 'inline_extension' && writesFallback(node)) return []
  return [lang ?? '', attrs?.id ?? '', ...attrs?.classes ?? [], ...(attrs?.keyValues ?? []).flat()]
}

/** What the source holds for `node` itself behind the nodes in it. */
export function partsBehind(node: Node): string[] {
  if (!INLINE_TYPES.has(node.type)) return []
  const parts = attributeParts(node)
  if (node.type === 'link') return [...linkParts(node), ...parts]
  return node.type === 'image' ? [node.key ?? node.src ?? '', node.tooltip ?? '', ...parts] : parts
}

/** A node of the tree that the source holds as itself, by its place in the written text. */
interface TreeNode {
  kind: string
  start: number
  /** Without the target and the attributes of the node. */
  end: number
}

/** A node of a walk in document order. */
interface Step {
  place: Place
  /** The constructs of the node that can stand for one of the source. */
  found: readonly Construct[]
  /** Whether the source holds parts for the node itself. */
  isWritten: boolean
}

/** What the source holds for the nodes of a walk, as one text. */
class WrittenText {
  readonly text: string
  readonly nodes: TreeNode[] = []
  private readonly parts: string[] = []
  private length = 0
  /** The nodes around the place. The source holds nothing for one without a `node`. */
  private readonly open: { place: Place, node: Node | undefined, found: readonly TreeNode[] }[] = []

  constructor(steps: readonly Step[]) {
    for (const step of steps) this.enter(step)
    this.leave(undefined)
    this.text = this.parts.join('')
  }

  private add(parts: readonly string[]): void {
    for (const part of parts) {
      if (part === '') continue
      this.parts.push(part)
      this.length += part.length
    }
  }

  /** Leaves each node below the one above `place` and enters the one there. */
  private enter({ place, found, isWritten }: Step): void {
    this.leave(place.above)
    const { node } = place
    // Nothing stands in a text or behind it.
    if (node.type === 'text') {
      if (isWritten) this.add([node.value])
      return
    }
    const nodes: TreeNode[] = []
    for (const construct of found) {
      const kind = kindOf(construct)
      if (kind !== undefined) nodes.push({ kind, start: this.length, end: this.length })
    }
    this.open.push({ place, node: isWritten ? node : undefined, found: nodes })
    if (isWritten) this.add(partsBefore(node))
    pushAll(this.nodes, nodes)
  }

  /** Leaves each open node below `above`. */
  private leave(above: Place | undefined): void {
    for (let last = this.open.at(-1); last !== undefined && last.place !== above; last = this.open.at(-1)) {
      this.open.pop()
      for (const node of last.found) node.end = this.length
      if (last.node !== undefined) this.add(partsBehind(last.node))
    }
  }
}

/** The letters of a text, and how many of them stand in front of each of the `places` in it. */
class PlacedLetters {
  readonly letters: string
  private readonly counts = new Map<number, number>()

  constructor(text: string, places: Iterable<number>) {
    const runs: string[] = []
    let count = 0
    let from = 0
    for (const at of [...new Set(places)].sort((a, b) => a - b)) {
      const run = text.slice(from, at).replaceAll(NOT_KEPT, '')
      runs.push(run)
      count += run.length
      this.counts.set(at, count)
      from = at
    }
    runs.push(text.slice(from).replaceAll(NOT_KEPT, ''))
    this.letters = runs.join('')
  }

  before(at: number): number {
    return this.counts.get(at) ?? 0
  }
}

/** What is no letter, with its place in a text and how many letters stand in front of it. */
interface Sign {
  at: number
  letters: number
  value: string
}

function signsOf(text: string): Sign[] {
  const signs: Sign[] = []
  let letters = 0
  for (const { index, 0: value, 1: run } of text.matchAll(LETTERS_OR_SIGN)) {
    if (run === undefined) signs.push({ at: index, letters, value })
    else letters += run.length
  }
  return signs
}

/** How many of `signs` stand in front of the place `at`. */
function signsBefore(signs: readonly { at: number }[], at: number): number {
  let [low, high] = [0, signs.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if ((signs[middle]?.at ?? Infinity) < at) low = middle + 1
    else high = middle
  }
  return low
}

/** A node that starts at the same shared letters as others of its kind. */
interface Candidate {
  /** How many shared letters stand up to its end. */
  end: number
  /** Where it starts, which tells it from one with the same letters. */
  at: number
}

interface Found extends Candidate {
  place: Place
}

function grouped<Item, Key>(items: Iterable<Item>, keyOf: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [item])
    else group.push(item)
  }
  return groups
}

/** The signs of a source beside those of the tree. */
class SharedSigns {
  private readonly source: string
  private readonly text: string
  private readonly shared: SharedLetters
  /** The signs of the tree, and how many of them stand in front of each sign of the source. */
  private known: { tree: readonly Sign[], source: readonly { at: number, before: number }[] } | undefined

  constructor(source: string, text: string, shared: SharedLetters) {
    this.source = source
    this.text = text
    this.shared = shared
  }

  /**
   * The signs of the source hold those of the tree and the marks of its nodes, so between two shared letters each sign is
   * the next equal one.
   */
  private signs(): NonNullable<SharedSigns['known']> {
    if (this.known !== undefined) return this.known
    const written = signsOf(this.text)
    const gapOf = ({ letters }: Sign): number => this.shared.left[letters] ?? 0
    const signs: { at: number, before: number }[] = []
    let next = 0
    for (const { at, letters, value } of signsOf(this.source)) {
      const gap = this.shared.right[letters] ?? 0
      for (let sign = written[next]; sign !== undefined && gapOf(sign) < gap; sign = written[next]) next++
      signs.push({ at, before: next })
      const sign = written[next]
      if (sign?.value === value && gapOf(sign) === gap) next++
    }
    this.known = { tree: written, source: signs }
    return this.known
  }

  /** Whether no more signs stand in front of the place `at` of the tree than in front of the place `place` of the source. */
  isReached(at: number, place: number): boolean {
    const { tree, source } = this.signs()
    return signsBefore(tree, at) <= (source[signsBefore(source, place)]?.before ?? tree.length)
  }
}

/** Splits the nodes `found` with one start and end into those that stand for one of the `tree` there and the others. */
function bySigns(found: readonly Found[], tree: readonly Candidate[], signs: SharedSigns): [own: Found[], others: Found[]] {
  const own: Found[] = []
  const others: Found[] = []
  for (const [index, node] of found.entries()) {
    const next = tree[own.length]
    const isNeeded = found.length - index <= tree.length - own.length
    const isOwn = next !== undefined && (isNeeded || signs.isReached(next.at, node.at));
    (isOwn ? own : others).push(node)
  }
  return [own, others]
}

/**
 * The nodes `found` in the source at one place that stand for those of the `tree` there: as many as these, first the ones
 * with an equal end. Both are in document order.
 */
function matched(found: readonly Found[], tree: readonly Candidate[], signs: SharedSigns): readonly Found[] {
  if (found.length <= tree.length) return found
  const wanted = grouped(tree, ({ end }) => end)
  const nodes: Found[] = []
  const others: Found[] = []
  for (const [end, group] of grouped(found, (node) => node.end)) {
    const [own, rest] = bySigns(group, wanted.get(end) ?? [], signs)
    pushAll(nodes, own)
    pushAll(others, rest)
  }
  others.sort((a, b) => a.at - b.at)
  return [...nodes, ...others.slice(0, tree.length - nodes.length)]
}

/** The kinds of the nodes with a construct in `byKey` that a source holds more often than the tree, which holds each one `count` times. */
function surplusKinds(byKey: ReadonlyMap<string, readonly Construct[]>, read: readonly Construct[],
  count: (key: string) => number): ReadonlySet<string> {
  const kinds = new Set<string>()
  const surplus = new Set<Place>()
  for (const [key, found] of byKey) {
    if (found.length <= count(key)) continue
    for (const construct of found) {
      const kind = kindOf(construct)
      if (kind === undefined) surplus.add(construct.place)
      else kinds.add(kind)
    }
  }
  if (surplus.size === 0) return kinds
  for (const construct of read) if (surplus.has(construct.place)) kinds.add(kindOf(construct) ?? '')
  return kinds
}

/** A node of a source that can stand for one of the tree. */
interface Placed {
  kind: string
  place: Place
  start: number
  end: number
}

/** The nodes of `kinds` in `read` that have a range of their own, in the parse of `source`, without their attributes. */
function placedNodes(read: readonly Construct[], kinds: ReadonlySet<string>, source: string): Placed[] {
  const nodes = read.flatMap((construct) => {
    const { node, place } = construct
    const kind = kindOf(construct)
    if (kind === undefined || !kinds.has(kind) || node.pos === undefined) return []
    const { startOffset: start, endOffset: end } = node.pos
    const hasAttributes = node.attrs !== undefined || node.lang !== undefined
    return [{ kind, place, start, end, inner: hasAttributes ? childNodes(node).at(-1)?.pos?.endOffset ?? start : end }]
  })
  const cursor = new ByteCursor(source)
  const bytes = new Set(nodes.flatMap(({ start, inner, end }) => [start, inner, end]))
  const offsets = new Map([...bytes].sort((a, b) => a - b).map((byte) => [byte, cursor.stringOffset(byte)]))
  const offsetOf = (byte: number): number => offsets.get(byte) ?? 0
  return nodes.map(({ kind, place, start, inner, end }) => ({
    kind, place, start: offsetOf(start),
    end: inner === end ? offsetOf(end) : attributesStart(source, offsetOf(inner), offsetOf(end)),
  }))
}

/** The inline nodes that the tree holds, with their places in the written letters. */
export class TreeNodes {
  private readonly steps: Step[] = []
  private kinds: ReadonlySet<string | undefined> | undefined
  private known: { written: WrittenText, letters: PlacedLetters } | undefined
  /** The letters of the source beside those of the tree. A backslash is no letter, so they are the same in each round. */
  private shared: { source: string, letters: SharedLetters } | undefined

  /** Adds the next node of the walk. What the source holds for it is only looked up once a source holds a surplus. */
  add(place: Place, found: readonly Construct[], isWritten: boolean): void {
    this.steps.push({ place, found, isWritten })
  }

  /** Whether one of `kinds` can stand for a node of the tree. */
  private holdsKind(kinds: ReadonlySet<string>): boolean {
    if (kinds.size === 0) return false
    this.kinds ??= new Set(this.steps.flatMap(({ found }) => found.map(kindOf)))
    return [...kinds].some((kind) => this.kinds?.has(kind))
  }

  private written(): { written: WrittenText, letters: PlacedLetters } {
    if (this.known === undefined) {
      const written = new WrittenText(this.steps)
      this.known = { written, letters: new PlacedLetters(written.text, written.nodes.flatMap(({ start, end }) => [start, end])) }
    }
    return this.known
  }

  private sharedWith(tree: string, source: string): SharedLetters {
    if (this.shared?.source !== source) this.shared = { source, letters: new SharedLetters(tree, source) }
    return this.shared.letters
  }

  /**
   * The constructs of `read`, the parse of `source`, whose nodes stand for one of the tree. Only the kinds that the source
   * holds more often than the tree are looked at, which holds each construct `count` times. `byKey` has those of `read`.
   */
  heldIn(read: readonly Construct[], byKey: ReadonlyMap<string, readonly Construct[]>, source: string,
    count: (key: string) => number): readonly Construct[] {
    const kinds = surplusKinds(byKey, read, count)
    if (!this.holdsKind(kinds)) return []
    const { written, letters: tree } = this.written()
    const nodes = placedNodes(read, kinds, source)
    const placed = new PlacedLetters(source, nodes.flatMap(({ start, end }) => [start, end]))
    const shared = this.sharedWith(tree.letters, placed.letters)
    const signs = new SharedSigns(source, written.text, shared)
    const held = grouped(written.nodes.filter(({ kind }) => kinds.has(kind)), ({ kind, start }) => {
      const letters = tree.before(start)
      const shares = shared.left[letters] ?? 0
      return `${shares} ${(shared.left[letters + 1] ?? 0) > shares} ${kind}`
    })
    const marked = new Set<Place>()
    const found = new Map<string, Found[]>()
    for (const { kind, place, start, end } of nodes) {
      const letters = placed.before(start)
      const shares = shared.right[letters] ?? 0
      const isShared = (shared.right[letters + 1] ?? 0) > shares
      const key = `${shares} ${isShared} ${kind}`
      if (held.has(key)) {
        const same = found.get(key) ?? []
        same.push({ place, end: shared.right[placed.before(end)] ?? 0, at: start })
        found.set(key, same)
      }
    }
    for (const [key, same] of found) {
      const wanted = (held.get(key) ?? []).map(({ start, end }) => ({ end: shared.left[tree.before(end)] ?? 0, at: start }))
      for (const { place } of matched(same, wanted, signs)) marked.add(place)
    }
    // A text can give a node of the tree attributes.
    return read.filter(({ place, part }) => part !== 'attribute' && marked.has(place))
  }
}
