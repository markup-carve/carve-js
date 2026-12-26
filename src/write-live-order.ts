// The order of a tree: its letters, and between them the attributes, raw formats and targets of nodes and those that
// texts only spell. Two orders side by side tell what became of each one (write-live-text.ts).

/** The lengths of the groups of letters that two texts are matched by: the shorter ones fill the gaps of the longer ones. */
const GROUPS = [32, 16, 8, 4, 2]

/** An attribute, raw format or target, whose sign stands at `at`. A text that spells it has no `owner`. */
export interface Mark<Owner> {
  at: number
  owner: Owner | undefined
}

/** The letters of a tree with a sign for each construct, and the marks of the constructs by their keys. */
export class Order<Owner> {
  letters = ''
  private readonly marks = new Map<string, Mark<Owner>[]>()

  mark(key: string, at: number, owner?: Owner): void {
    const known = this.marks.get(key)
    if (known === undefined) this.marks.set(key, [{ at, owner }])
    else known.push({ at, owner })
  }

  of(key: string): readonly Mark<Owner>[] {
    return this.marks.get(key) ?? []
  }

  isSpelled(key: string): boolean {
    return this.of(key).some(({ owner }) => owner === undefined)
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

/** The letters that two texts share in one order. The cost is linear: each step passes what it looked at. */
class SharedLetters {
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
    let gaps: Gap[] = [{ from: 0, to: one.length, start: 0, end: other.length }]
    for (const size of GROUPS) gaps = gaps.flatMap((gap) => this.match(gap, size))
    for (const gap of gaps) this.shareEnds(gap)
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
    while (from < gap.to && start < gap.end && this.one[from] === this.other[start]) this.share(from++, start++)
    return { ...gap, from, start }
  }

  /** Shares single letters last: at the end of a gap, they often belong to a lost node. */
  private shareEnds(gap: Gap): void {
    const { from, start } = this.shareStart(gap)
    let { to, end } = gap
    while (from < to && start < end && this.one[to - 1] === this.other[end - 1]) this.share(--to, --end)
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

/** The marks between the same shared letters, by the number of letters before them. */
function byPlace<Owner>(marks: readonly Mark<Owner>[], shared: Int32Array): Map<number, Mark<Owner>[]> {
  const places = new Map<number, Mark<Owner>[]>()
  for (const mark of marks) {
    const place = shared[mark.at] ?? 0
    const known = places.get(place)
    if (known === undefined) places.set(place, [mark])
    else known.push(mark)
  }
  return places
}

/** `marks` without the first `count` of nodes: a node can be lost, a text stays. */
function withoutNodes<Owner>(marks: readonly Mark<Owner>[], count: number): Mark<Owner>[] {
  let left = count
  return marks.filter(({ owner }) => owner === undefined || left-- <= 0)
}

function textCount(marks: readonly Mark<unknown>[]): number {
  return marks.filter(({ owner }) => owner === undefined).length
}

/** The owners in `found` that stand where `wanted` has a text. Only a lost raw node leaves its format in a text. */
function ownersAtTexts<Owner>(wanted: readonly Mark<Owner>[], found: readonly Mark<Owner>[], isRaw: boolean): Owner[] {
  if (!isRaw && textCount(found) >= textCount(wanted)) return []
  const extra = found.length - wanted.length
  const texts = withoutNodes(wanted, -extra)
  const read = withoutNodes([...found].reverse(), extra).reverse()
  return read.flatMap(({ owner }, at) => {
    const text = texts[at]
    return owner !== undefined && text !== undefined && text.owner === undefined ? [owner] : []
  })
}

/** What the orders of a tree and of its source say about each other. */
export class OrderPair<Owner> {
  private readonly tree: Order<Owner>
  private readonly source: Order<Owner>
  private shared: SharedLetters | undefined
  private readonly known = new Map<string, ReadonlySet<Owner>>()

  constructor(tree: Order<Owner>, source: Order<Owner>) {
    this.tree = tree
    this.source = source
  }

  /** The owners of `key` in the source that stand in the place of a text of the tree. */
  atTexts(key: string, isRaw: boolean): ReadonlySet<Owner> {
    const known = this.known.get(key) ?? new Set(this.tree.isSpelled(key) ? this.compare(key, isRaw) : [])
    this.known.set(key, known)
    return known
  }

  private compare(key: string, isRaw: boolean): Owner[] {
    this.shared ??= new SharedLetters(this.tree.letters, this.source.letters)
    const wanted = byPlace(this.tree.of(key), this.shared.left)
    const found = byPlace(this.source.of(key), this.shared.right)
    return [...found].flatMap(([place, marks]) => ownersAtTexts(wanted.get(place) ?? [], marks, isRaw))
  }
}
