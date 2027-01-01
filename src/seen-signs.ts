// The `%%` that the passes of a read kept (C2-I-074), in source order. Each pass shows most of them again, and each part of a
// content needs only those in it, so both take the front of the list and leave the rest alone.

/** The ascending `values` without repeats. A label that closes may show a `%%` that the pass then comes to again. */
function ascending(values: readonly number[]): readonly number[] {
  for (let at = 1; at < values.length; at++) {
    if ((values[at - 1] ?? 0) >= (values[at] ?? 0)) return [...new Set(values)].sort((a, b) => a - b)
  }
  return values
}

export class SeenSigns {
  /** In descending order, so that the front of the content is where a list grows and shrinks. */
  private readonly signs: number[] = []

  get size(): number {
    return this.signs.length
  }

  /** The first one, or Infinity. */
  get first(): number {
    return this.signs.at(-1) ?? Infinity
  }

  /** The one that `behind` others stand behind. */
  at(behind: number): number {
    return this.signs[behind] ?? Infinity
  }

  clear(): void {
    if (this.signs.length > 0) this.signs.length = 0
  }

  /** Leaves out those in front of `pos`. */
  dropBefore(pos: number): void {
    while (this.first < pos) this.signs.pop()
  }

  /** Adds those that a pass kept. */
  add(kept: readonly number[]): void {
    const last = kept.length > 0 ? Math.max(kept.at(-1) ?? 0, kept[0] ?? 0) : -1
    if (last < 0) return
    const merged = this.with(kept, last + 1)
    this.dropBefore(last + 1)
    for (let at = merged.length - 1; at >= 0; at--) this.signs.push(merged[at] ?? 0)
  }

  /** Those in front of `to` and those that a pass `kept` there, in source order. */
  with(kept: readonly number[], to: number): number[] {
    const { signs } = this
    const other = ascending(kept)
    const merged: number[] = []
    let sign = signs.length - 1
    let next = 0
    for (;;) {
      const seen = signs[sign] ?? Infinity
      const shown = other[next] ?? Infinity
      const at = Math.min(seen, shown)
      if (at >= to || at === Infinity) return merged
      merged.push(at)
      if (seen === at) sign--
      if (shown === at) next++
    }
  }
}
