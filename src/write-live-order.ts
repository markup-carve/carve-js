// The order of a tree: its letters, and between them the attributes, raw formats and targets of nodes and those that
// texts only spell. Two orders side by side tell what became of each one (write-live-text.ts).
import { append } from './append.ts'

const LONGEST_GROUP = 32

/** The lengths of the groups of letters that two texts are matched by: the shorter ones fill the gaps of the longer ones. */
const GROUPS = [LONGEST_GROUP, 16, 8, 4, 2]

/** What a mark of a node belongs to. */
interface Host {
  node: { type: string }
}

/** An attribute, raw format or target behind the first `at` letters. A text that spells it has no `owner`. */
export interface Mark<Owner> {
  at: number
  /** The number of marks before this one. */
  index: number
  owner: Owner | undefined
}

/** The letters of a slot, as of a title: from `start` up to `end`. */
export interface SlotRange {
  start: number
  end: number
  /** The marks in the slot: from `first` up to `last`. */
  first: number
  last: number
  /** Whether the write names a loss at the slot or around it. Only such a slot can be lost. */
  isReported: boolean
}

/** How many letters behind a slot tell it from another one. */
const REST = 16

function withRest(letters: string, { start, end }: SlotRange): string {
  return `${letters.slice(start, end)} ${letters.slice(end, end + REST)}`
}

function alone(letters: string, { start, end }: SlotRange): string {
  return letters.slice(start, end)
}

/** The list of `key`, which starts out empty. */
function mapped<Key, Item>(lists: Map<Key, Item[]>, key: Key): Item[] {
  const known = lists.get(key) ?? []
  if (known.length === 0) lists.set(key, known)
  return known
}

/** The letters of a tree, and the marks between them by the keys of the constructs. */
export class Order<Owner> {
  letters = ''
  /** The slots beside the children of a node. A write can lose one with its text. */
  readonly slots: SlotRange[] = []
  private readonly marks = new Map<string, Mark<Owner>[]>()

  private count = 0

  mark(key: string, owner?: Owner): void {
    mapped(this.marks, key).push({ at: this.letters.length, index: this.count++, owner })
  }

  startSlot(isReported: boolean): SlotRange {
    const slot = { start: -1, end: -1, first: 0, last: 0, isReported }
    this.slots.push(slot)
    return slot
  }

  /** Enters a node of `slot`. */
  enterSlot(slot: SlotRange): void {
    if (slot.start < 0) Object.assign(slot, { start: this.letters.length, first: this.count })
  }

  /** Leaves a node of `slot`. */
  leaveSlot(slot: SlotRange): void {
    Object.assign(slot, { end: this.letters.length, last: this.count })
  }

  of(key: string): readonly Mark<Owner>[] {
    return this.marks.get(key) ?? []
  }

  isSpelled(key: string): boolean {
    return this.of(key).some(({ owner }) => owner === undefined)
  }

  /** The slots that `source` lacks, in order: what a lost title spells is no text of the source. */
  lostIn(source: Order<Owner>): SlotRange[] {
    // Of two slots with the same letters, the one without a report is the one in the source.
    let left = this.slots.filter(({ isReported }) => !isReported)
    append(left, this.slots.filter(({ isReported }) => isReported))
    let found: readonly SlotRange[] = source.slots
    // Two slots can have the same letters, so those behind them are compared too.
    for (const textOf of left.length === 0 ? [] : [withRest, alone]) {
      const texts = new Map<string, SlotRange[]>()
      for (const slot of found) mapped(texts, textOf(source.letters, slot)).push(slot)
      left = left.filter((slot) => texts.get(textOf(this.letters, slot))?.shift() === undefined)
      found = [...texts.values()].flat()
    }
    return left.filter(({ isReported }) => isReported).sort((a, b) => a.start - b.start)
  }

  /** The order without the slots `lost`. */
  without(lost: readonly SlotRange[]): Order<Owner> {
    if (lost.length === 0) return this
    const order = new Order<Owner>()
    const places = new Int32Array(this.letters.length + 1)
    const isLost = new Uint8Array(this.count)
    let from = 0
    for (const { start, end, first, last } of [...lost, { start: this.letters.length, end: 0, first: 0, last: 0 }]) {
      isLost.fill(1, first, last)
      for (let at = from; at <= start; at++) places[at] = order.letters.length + at - from
      order.letters += this.letters.slice(from, start)
      from = Math.max(from, end)
    }
    for (const [key, marks] of this.marks) {
      order.marks.set(key, marks.filter(({ index }) => isLost[index] === 0).map((mark) => ({ ...mark, at: places[mark.at] ?? 0 })))
    }
    return order
  }
}

/** Part of the letters of both texts: `from` up to `to` in the left one, `start` up to `end` in the right one. */
interface Gap {
  from: number
  to: number
  start: number
  end: number
}

/** Where each group of letters of the left text of a gap stands. */
class Groups {
  private readonly heads = new Map<string, number>()
  private readonly nexts: Int32Array
  private readonly from: number

  constructor(left: string, { from, to }: Gap, size: number) {
    this.from = from
    this.nexts = new Int32Array(Math.max(0, to - from)).fill(-1)
    for (let at = to - size; at >= from; at--) {
      const group = left.slice(at, at + size)
      this.nexts[at - from] = this.heads.get(group) ?? -1
      this.heads.set(group, at)
    }
  }

  /** The first place of `group` at or behind `at`. `at` only grows, so each place is passed once. */
  next(group: string, at: number): number | undefined {
    let head = this.heads.get(group)
    if (head === undefined || head >= at) return head
    while (head >= 0 && head < at) head = this.nexts[head - this.from] ?? -1
    if (head < 0) this.heads.delete(group)
    else this.heads.set(group, head)
    return head < 0 ? undefined : head
  }
}

/** How many letters are compared at once. */
const CHUNK = 64

/** The letters that two texts share in one order. The cost is linear: each step passes what it looked at. */
export class SharedLetters {
  /** How many shared letters stand before each letter and before the end. */
  readonly left: Int32Array
  readonly right: Int32Array

  private readonly one: string
  private readonly other: string

  constructor(one: string, other: string) {
    this.one = one
    this.other = other
    this.left = new Int32Array(one.length + 1)
    this.right = new Int32Array(other.length + 1)
    let gaps = [this.shareEnd(this.shareStart({ from: 0, to: one.length, start: 0, end: other.length }), LONGEST_GROUP)]
    for (const size of GROUPS) gaps = gaps.flatMap((gap) => this.match(gap, size))
    // Single letters come last: at the end of a gap, they often belong to a lost node.
    for (const gap of gaps) this.shareEnd(this.shareStart(gap), 1)
    for (const counts of [this.left, this.right]) {
      let shared = 0
      counts.forEach((isShared, at) => {
        counts[at] = shared
        shared += isShared
      })
    }
  }

  private share(at: number, place: number): void {
    this.left[at] = 1
    this.right[place] = 1
  }

  /** Shares the letters that both texts of `gap` start with, and gives what is left. */
  private shareStart(gap: Gap): Gap {
    let { from, start } = gap
    // Most of two texts is the same, so whole chunks are looked at first.
    while (from + CHUNK <= gap.to && start + CHUNK <= gap.end && this.one.startsWith(this.other.slice(start, start + CHUNK), from)) {
      this.left.fill(1, from, from + CHUNK)
      this.right.fill(1, start, start + CHUNK)
      from += CHUNK
      start += CHUNK
    }
    while (from < gap.to && start < gap.end && this.one[from] === this.other[start]) this.share(from++, start++)
    return { ...gap, from, start }
  }

  /** Shares the letters that both texts of `gap` end with if there are `least` of them, and gives what is left. */
  private shareEnd(gap: Gap, least: number): Gap {
    let { to, end } = gap
    while (gap.from < to && gap.start < end && this.one[to - 1] === this.other[end - 1]) {
      to--
      end--
    }
    if (gap.to - to < least) return gap
    for (let at = to, place = end; at < gap.to; at++, place++) this.share(at, place)
    return { ...gap, to, end }
  }

  /** Matches `gap` by groups of `size` letters, and gives the gaps that stay. */
  private match(gap: Gap, size: number): Gap[] {
    const rest: Gap[] = []
    let left = this.shareStart(gap)
    const groups = new Groups(this.one, left, size)
    while (left.from < left.to && left.start < left.end) {
      const next = this.nearest(groups, left, size)
      if (next.from > left.from && next.start > left.start) rest.push({ ...left, to: next.from, end: next.start })
      left = this.shareStart({ ...left, ...next })
    }
    return rest
  }

  /** Where both texts go on with one group of letters, with the fewest letters passed, else their ends. */
  private nearest(groups: Groups, { from, to, start, end }: Gap, size: number): { from: number, start: number } {
    let best = { from: to, start: end }
    let passed = Infinity
    for (let place = start; place + size <= end && place - start < passed; place++) {
      const at = groups.next(this.other.slice(place, place + size), from)
      if (at === undefined || at - from + place - start >= passed) continue
      best = { from: at, start: place }
      passed = at - from + place - start
    }
    return best
  }
}

/** The marks between the same shared letters, by the number of those before them. */
function byPlace<Owner>(marks: readonly Mark<Owner>[], shared: Int32Array): Map<number, Mark<Owner>[]> {
  const places = new Map<number, Mark<Owner>[]>()
  for (const mark of marks) {
    mapped(places, shared[mark.at] ?? 0).push(mark)
  }
  return places
}

/** `marks` without the first `count` of nodes: a node can be lost, a text stays. */
function withoutNodes<Owner>(marks: readonly Mark<Owner>[], count: number): Mark<Owner>[] {
  let left = count
  return marks.filter(({ owner }) => owner === undefined || left-- <= 0)
}

function textCount<Owner>(marks: readonly Mark<Owner>[]): number {
  return marks.filter(({ owner }) => owner === undefined).length
}

/** `wanted` without the marks that `found` lacks. */
function withoutLost<Owner extends Host>(wanted: readonly Mark<Owner>[], found: readonly Mark<Owner>[], part: string): Mark<Owner>[] {
  let surplus = wanted.length - found.length
  const hosts = new Set(found.map(({ owner }) => owner?.node.type))
  const isLost = (isGone: boolean): boolean => isGone && surplus-- > 0
  const hosted = wanted.filter(({ owner }) => !isLost(owner !== undefined && !hosts.has(owner.node.type)))
  // The parse joins an attribute with the same ones behind it.
  let hostedAt = -1
  const apart = hosted.filter(({ at, owner }) => {
    if (owner !== undefined) hostedAt = at
    return !isLost(part === 'attribute' && owner === undefined && hostedAt === at)
  })
  return withoutNodes(apart, surplus)
}

/** The owners in `found` that stand where `wanted` has a text. Only a lost raw node leaves its format in a text. */
function ownersAtTexts<Owner extends Host>(wanted: readonly Mark<Owner>[], found: readonly Mark<Owner>[], part: string): Owner[] {
  if (part !== 'raw' && textCount(found) >= textCount(wanted)) return []
  const texts = withoutLost(wanted, found, part)
  const read = withoutNodes([...found].reverse(), found.length - wanted.length).reverse()
  return read.flatMap(({ owner }, at) => {
    const text = texts[at]
    return owner !== undefined && text !== undefined && text.owner === undefined ? [owner] : []
  })
}

/** What the orders of a tree and of its source say about each other. */
export class OrderPair<Owner extends Host> {
  private readonly tree: Order<Owner>
  private readonly source: Order<Owner>
  private shared: SharedLetters | undefined
  private readonly known = new Map<string, ReadonlySet<Owner>>()

  constructor(tree: Order<Owner>, source: Order<Owner>) {
    this.tree = tree.without(tree.lostIn(source))
    this.source = source
  }

  /** The owners of `key` in the source that stand in the place of a text of the tree. */
  atTexts(key: string, part: string): ReadonlySet<Owner> {
    const known = this.known.get(key) ?? new Set(this.tree.isSpelled(key) ? this.compare(key, part) : [])
    this.known.set(key, known)
    return known
  }

  private compare(key: string, part: string): Owner[] {
    this.shared ??= new SharedLetters(this.tree.letters, this.source.letters)
    const wanted = byPlace(this.tree.of(key), this.shared.left)
    const found = byPlace(this.source.of(key), this.shared.right)
    return [...found].flatMap(([place, marks]) => ownersAtTexts(wanted.get(place) ?? [], marks, part))
  }
}
