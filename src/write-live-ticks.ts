// The code spans that the texts of a tree would read as: what stands between two backtick runs of one length.

const BASE = 0x01000193

/** Hashes of any part of `text` in constant time: the values between nested runs overlap, so reading each would add up. */
class PartHashes {
  private readonly sums: Int32Array
  private readonly powers: Int32Array

  constructor(text: string) {
    this.sums = new Int32Array(text.length + 1)
    this.powers = new Int32Array(text.length + 1).fill(1)
    for (let at = 0; at < text.length; at++) {
      this.sums[at + 1] = Math.imul(this.sums[at] ?? 0, BASE) + text.charCodeAt(at)
      this.powers[at + 1] = Math.imul(this.powers[at] ?? 0, BASE)
    }
  }

  /** The length and the hash of the part from `start` to `end`. */
  key(start: number, end: number): string {
    const before = Math.imul(this.sums[start] ?? 0, this.powers[end - start] ?? 0)
    return `${end - start} ${((this.sums[end] ?? 0) - before) | 0}`
  }
}

export class TickedTexts {
  /** Where the values of each key stand. */
  private readonly places = new Map<string, { text: string, start: number }[]>()
  private readonly keep: (text: string) => string
  private readonly mark: string | undefined

  /** `keep` leaves out the characters that do not count, one by one. With `mark`, only values that hold it are noted. */
  constructor(keep: (text: string) => string, mark?: string) {
    this.keep = keep
    this.mark = mark
  }

  /** Notes what stands between each backtick run of `text` and the next one of its length. */
  add(text: string): void {
    const runs: { length: number, start: number, end: number, marks: number }[] = []
    let kept = ''
    let from = 0
    let marks = 0
    for (const { 0: run, index } of text.matchAll(/`+/gu)) {
      const part = text.slice(from, index)
      if (this.mark !== undefined) marks += part.split(this.mark).length - 1
      kept += this.keep(part)
      const start = kept.length
      kept += this.keep(run)
      runs.push({ length: run.length, start, end: kept.length, marks })
      from = index + run.length
    }
    if (runs.length < 2) return
    const hashes = new PartHashes(kept)
    const nextOfLength = new Map<number, { start: number, marks: number }>()
    for (const run of runs.reverse()) {
      const closer = nextOfLength.get(run.length)
      nextOfLength.set(run.length, run)
      if (closer === undefined || (this.mark !== undefined && closer.marks === run.marks)) continue
      const key = hashes.key(run.end, closer.start)
      const places = this.places.get(key) ?? []
      this.places.set(key, places)
      places.push({ text: kept, start: run.end })
    }
  }

  has(value: string): boolean {
    if (this.places.size === 0) return false
    const kept = this.keep(value)
    const places = this.places.get(new PartHashes(kept).key(0, kept.length))
    return places?.some(({ text, start }) => text.startsWith(kept, start)) === true
  }
}
