// The cells of a written table row that its source still holds. Where cells are joined or split, both rows are compared
// between them.

/** The places of the items with each key. An item without a key matches no other one. */
function placesByKey(keys: readonly (string | undefined)[]): Map<string, number[]> {
  const places = new Map<string, number[]>()
  for (const [at, key] of keys.entries()) {
    if (key === undefined) continue
    const same = places.get(key)
    if (same === undefined) places.set(key, [at])
    else same.push(at)
  }
  return places
}

/** The places of a cell in the written row and in its source. */
type Pair = readonly [written: number, read: number]

/** The cells that both rows hold, in the order of both. Where one row has more equal ones, nothing shows which are the same. */
function keptCells(written: readonly (string | undefined)[], read: readonly (string | undefined)[]): Pair[] {
  const held = placesByKey(read)
  const pairs = [...placesByKey(written)].flatMap(([key, places]): Pair[] => {
    const others = held.get(key) ?? []
    return places.length === others.length ? places.map((place, nth): Pair => [place, others[nth] ?? 0]) : []
  }).sort(([a], [b]) => a - b)
  let last = -1
  return pairs.filter(([, place]) => {
    if (place < last) return false
    last = place
    return true
  })
}

/** A part of the written row and the part of its source in the same place: where each starts, and where it ends. */
export interface Gap {
  readonly written: Pair
  readonly read: Pair
}

/** The parts of both rows around the cells that they both hold. */
export function gapsBetween(written: readonly (string | undefined)[], read: readonly (string | undefined)[]): Gap[] {
  let [start, from] = [0, 0]
  const gaps: Gap[] = []
  for (const [place, at] of [...keptCells(written, read), [written.length, read.length] as const]) {
    if (place > start || at > from) gaps.push({ written: [start, place], read: [from, at] })
    start = place + 1
    from = at + 1
  }
  return gaps
}
