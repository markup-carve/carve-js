// The sequence alignment of renderDiff (C2-H-220): longest common subsequence, then pairing inside each gap.
export type Kind = 'same' | 'pair' | 'old' | 'new'
export interface Step<T> { kind: Kind, old?: T, next?: T }

function scores<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): Uint32Array {
  const width = next.length + 1
  const score = new Uint32Array((old.length + 1) * width)
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      score[i * width + j] = same(old[i]!, next[j]!) ? 1 + score[(i + 1) * width + j + 1]!
        : Math.max(score[(i + 1) * width + j]!, score[i * width + j + 1]!)
    }
  }
  return score
}

function nextAnchor<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  score: Uint32Array, i: number, j: number): [number, number] | null {
  const width = next.length + 1
  const left = score[i * width + j]!
  for (let oi = i; oi < old.length; oi++) {
    if (score[oi * width + j]! < left) break
    for (let nj = j; nj < next.length; nj++) {
      if (same(old[oi]!, next[nj]!) && score[(oi + 1) * width + nj + 1]! === left - 1) return [oi, nj]
    }
  }
  return null
}

/** LCS with the earliest old sequence, then the earliest new sequence. */
function matrixAnchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  const score = scores(old, next, same)
  const result: [number, number][] = []
  let i = 0
  let j = 0
  while (score[i * (next.length + 1) + j]! > 0) {
    const pair = nextAnchor(old, next, same, score, i, j)
    if (pair === null) break
    result.push(pair)
    i = pair[0] + 1
    j = pair[1] + 1
  }
  return result
}

/** Two direction bits per cell and two score rows keep long alignments within practical memory. */
function packedDirections<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): Uint8Array {
  const width = next.length
  const directions = new Uint8Array(Math.ceil(old.length * width / 4))
  let following = new Uint32Array(width + 1)
  let current = new Uint32Array(width + 1)
  for (let i = old.length - 1; i >= 0; i--) {
    let canMatchRight = false
    for (let j = width - 1; j >= 0; j--) {
      const diagonal = same(old[i]!, next[j]!)
      const value = diagonal ? following[j + 1]! + 1 : Math.max(following[j]!, current[j + 1]!)
      current[j] = value
      const canMatch: boolean = diagonal || (value === current[j + 1]! && canMatchRight)
      const at = i * width + j
      directions[at >> 2] = (directions[at >> 2] ?? 0) |
        ((diagonal ? 2 : canMatch ? 1 : 0) << ((at & 3) * 2))
      canMatchRight = canMatch
    }
    const swap = following
    following = current
    current = swap
  }
  return directions
}

function readPackedAnchors(directions: Uint8Array, oldLength: number, width: number): [number, number][] {
  const result: [number, number][] = []
  let i = 0
  let j = 0
  while (i < oldLength && j < width) {
    const at = i * width + j
    const direction = (directions[at >> 2]! >> ((at & 3) * 2)) & 3
    if (direction === 2) { result.push([i, j]); i++; j++ }
    else if (direction === 1) j++
    else i++
  }
  return result
}

function packedAnchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  return readPackedAnchors(packedDirections(old, next, same), old.length, next.length)
}

function anchors<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): [number, number][] {
  return old.length * next.length > 4_000_000 ? packedAnchors(old, next, same) : matrixAnchors(old, next, same)
}

/** Pair compatible nodes in each gap; leave incompatible nodes as whole-node changes. */
function gap<T>(old: readonly T[], next: readonly T[], canPair: (a: T, b: T) => boolean): Step<T>[] {
  const out: Step<T>[] = []
  let search = 0
  const paired = new Set<number>()
  for (let i = 0; i < old.length; i++) {
    let match = -1
    for (let j = search; j < next.length; j++) if (!paired.has(j) && canPair(old[i]!, next[j]!)) { match = j; break }
    if (match < 0) { out.push({ kind: 'old', old: old[i]! }); continue }
    for (let j = search; j < match; j++) out.push({ kind: 'new', next: next[j]! })
    out.push({ kind: 'pair', old: old[i]!, next: next[match]! })
    paired.add(match)
    search = match + 1
  }
  for (let j = search; j < next.length; j++) if (!paired.has(j)) out.push({ kind: 'new', next: next[j]! })
  return out
}

function alignCore<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  canPair: (a: T, b: T) => boolean): Step<T>[] {
  const out: Step<T>[] = []
  let oi = 0
  let ni = 0
  for (const [o, n] of anchors(old, next, same)) {
    out.push(...gap(old.slice(oi, o), next.slice(ni, n), canPair))
    out.push({ kind: 'same', old: old[o]!, next: next[n]! })
    oi = o + 1; ni = n + 1
  }
  out.push(...gap(old.slice(oi), next.slice(ni), canPair))
  return out
}

export function align<T>(old: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean,
  canPair: (a: T, b: T) => boolean): Step<T>[] {
  let head = 0
  while (head < old.length && head < next.length && same(old[head]!, next[head]!)) head++
  let tail = 0
  while (tail < old.length - head && tail < next.length - head &&
    same(old[old.length - 1 - tail]!, next[next.length - 1 - tail]!)) tail++
  const first = old.slice(0, head).map((item, index) => ({ kind: 'same' as const, old: item, next: next[index]! }))
  const middle = alignCore(old.slice(head, old.length - tail), next.slice(head, next.length - tail), same, canPair)
  const last = old.slice(old.length - tail).map((item, index) =>
    ({ kind: 'same' as const, old: item, next: next[next.length - tail + index]! }))
  return [...first, ...middle, ...last]
}
