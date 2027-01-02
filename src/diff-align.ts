// The sequence alignment of renderDiff (C2-H-220): longest common subsequence, then pairing inside each gap.
import { append } from './append.ts'
export type Kind = 'same' | 'pair' | 'old' | 'new'
export interface Step<T> { kind: Kind, old?: T, next?: T }

/** C2-H-220: the most old by new item pairs between the common leading and trailing runs that are aligned. */
export const PAIR_BUDGET = 4_000_000

export interface Matcher<T> {
  same: (a: T, b: T) => boolean
  /** Equal for every two items `same` accepts. */
  key: (item: T) => string
  canPair: (a: T, b: T) => boolean
  /** Equal for every two items `canPair` accepts; without it every pair is tried. */
  pairKey?: (item: T) => string
}

/** Class numbers: two items get one number exactly when `same` accepts them. */
function classify<T>(old: readonly T[], next: readonly T[], matcher: Matcher<T>): [Int32Array, Int32Array] {
  const buckets = new Map<string, { item: T, id: number }[]>()
  let count = 0
  const idOf = (item: T): number => {
    const key = matcher.key(item)
    let bucket = buckets.get(key)
    if (bucket === undefined) { bucket = []; buckets.set(key, bucket) }
    const found = bucket.find((entry) => matcher.same(entry.item, item))
    if (found !== undefined) return found.id
    bucket.push({ item, id: count })
    return count++
  }
  return [Int32Array.from(old, idOf), Int32Array.from(next, idOf)]
}

/**
 * Old and new ids with a common leading run of `head` and trailing run of `tail` items. The LCS length of the suffixes
 * from `i` and `j` is the middle table plus `tail` while both stand before the trailing run, and otherwise the shorter
 * length: a suffix inside the trailing run is a suffix of the other side.
 */
class Alignment {
  private readonly score: Uint32Array
  private readonly width: number
  private readonly old: Int32Array
  private readonly next: Int32Array
  private readonly oldEnd: number
  private readonly nextEnd: number
  private readonly head: number

  constructor(old: Int32Array, next: Int32Array, oldEnd: number, nextEnd: number, head: number) {
    this.old = old
    this.next = next
    this.oldEnd = oldEnd
    this.nextEnd = nextEnd
    this.head = head
    this.width = nextEnd - head + 1
    this.score = new Uint32Array((oldEnd - head + 1) * this.width)
    const tail = old.length - oldEnd
    for (let i = oldEnd - 1; i >= head; i--) {
      const row = (i - head) * this.width
      for (let j = nextEnd - 1; j >= head; j--) {
        const at = row + j - head
        this.score[at] = old[i] === next[j] ? 1 + this.score[at + this.width + 1]!
          : Math.max(this.score[at + this.width]!, this.score[at + 1]!)
      }
    }
    if (tail > 0) for (let at = 0; at < this.score.length; at++) this.score[at] = this.score[at]! + tail
  }

  lcs(i: number, j: number): number {
    if (i < this.oldEnd && j < this.nextEnd) return this.score[(i - this.head) * this.width + j - this.head]!
    return Math.min(this.old.length - i, this.next.length - j)
  }

  /** The anchor after `(i, j)` with the earliest old index, then the earliest new index. */
  nextAnchor(i: number, j: number): [number, number] | null {
    const left = this.lcs(i, j)
    if (left === 0) return null
    for (let oi = i; oi < this.old.length; oi++) {
      if (this.lcs(oi, j) < left) break
      const nj = this.firstMatch(oi, j, left - 1)
      if (nj >= 0) return [oi, nj]
    }
    return null
  }

  private firstMatch(oi: number, j: number, rest: number): number {
    const id = this.old[oi]
    // lcs(oi + 1, nj + 1) is at most next.length - nj - 1.
    const scanEnd = Math.min(oi < this.oldEnd ? this.nextEnd : this.next.length, this.next.length - rest)
    for (let nj = j; nj < scanEnd; nj++) if (this.next[nj] === id && this.lcs(oi + 1, nj + 1) === rest) return nj
    // Before the trailing run, a match inside it leaves rest = next.length - nj - 1: only one place can.
    const nj = this.next.length - 1 - rest
    return nj >= scanEnd && nj >= j && this.next[nj] === id ? nj : -1
  }
}

/** The earliest new item from `search` on that is not paired yet and pairs with `item`, or -1. */
function pairable<T>(item: T, next: readonly T[], keys: readonly string[] | null, search: number,
  paired: ReadonlySet<number>, matcher: Matcher<T>): number {
  const key = keys === null ? null : matcher.pairKey!(item)
  for (let j = search; j < next.length; j++) {
    if (!paired.has(j) && (keys === null || keys[j] === key) && matcher.canPair(item, next[j]!)) return j
  }
  return -1
}

function gap<T>(old: readonly T[], next: readonly T[], matcher: Matcher<T>): Step<T>[] {
  const out: Step<T>[] = []
  const keys = matcher.pairKey === undefined ? null : next.map(matcher.pairKey)
  let search = 0
  const paired = new Set<number>()
  for (const item of old) {
    const match = pairable(item, next, keys, search, paired, matcher)
    if (match < 0) { out.push({ kind: 'old', old: item }); continue }
    for (let j = search; j < match; j++) out.push({ kind: 'new', next: next[j]! })
    out.push({ kind: 'pair', old: item, next: next[match]! })
    paired.add(match)
    search = match + 1
  }
  for (let j = search; j < next.length; j++) if (!paired.has(j)) out.push({ kind: 'new', next: next[j]! })
  return out
}

function sameRun<T>(old: readonly T[], next: readonly T[], from: number, to: number, shift: number): Step<T>[] {
  const out: Step<T>[] = []
  for (let i = from; i < to; i++) out.push({ kind: 'same', old: old[i]!, next: next[i + shift]! })
  return out
}

type Anchor = [number, number]

/** C2-H-220: if every old item present on the other side fits in order,
 * these anchors attain the LCS upper bound. Each gets its earliest match. */
function orderedAnchors(old: Int32Array, next: Int32Array, head: number): Anchor[] | null {
  const available = new Set(next.subarray(head))
  const anchors: Anchor[] = []
  let j = head
  for (let i = head; i < old.length; i++) {
    const id = old[i]
    if (id === undefined || !available.has(id)) continue
    while (j < next.length && next[j] !== id) j++
    if (j === next.length) return null
    anchors.push([i, j++])
  }
  return anchors
}

function* anchors(old: Int32Array, next: Int32Array, oldEnd: number, nextEnd: number,
  head: number): Generator<Anchor, void, void> {
  if ((oldEnd - head) * (nextEnd - head) > old.length + next.length) {
    const ordered = orderedAnchors(old, next, head)
    if (ordered) { yield* ordered; return }
  }
  const table = new Alignment(old, next, oldEnd, nextEnd, head)
  let pair = table.nextAnchor(head, head)
  while (pair !== null) {
    yield pair
    pair = table.nextAnchor(pair[0] + 1, pair[1] + 1)
  }
}

/** C2-H-220, C2-H-221: align by LCS, or past the pair budget delete the middle and insert the new one. */
export function align<T>(old: readonly T[], next: readonly T[], matcher: Matcher<T>): Step<T>[] {
  const [oldIds, nextIds] = classify(old, next, matcher)
  let head = 0
  while (head < old.length && head < next.length && oldIds[head] === nextIds[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < next.length - head &&
    oldIds[old.length - 1 - tail] === nextIds[next.length - 1 - tail]) tail++
  const oldEnd = old.length - tail
  const nextEnd = next.length - tail
  if ((oldEnd - head) * (nextEnd - head) > PAIR_BUDGET) {
    return [...sameRun(old, next, 0, head, 0),
      ...old.slice(head, oldEnd).map((item) => ({ kind: 'old' as const, old: item })),
      ...next.slice(head, nextEnd).map((item) => ({ kind: 'new' as const, next: item })),
      ...sameRun(old, next, oldEnd, old.length, nextEnd - oldEnd)]
  }
  const out = sameRun(old, next, 0, head, 0)
  let oi = head
  let ni = head
  for (const [o, n] of anchors(oldIds, nextIds, oldEnd, nextEnd, head)) {
    append(out, gap(old.slice(oi, o), next.slice(ni, n), matcher))
    out.push({ kind: 'same', old: old[o]!, next: next[n]! })
    oi = o + 1; ni = n + 1
  }
  append(out, gap(old.slice(oi), next.slice(ni), matcher))
  return out
}
