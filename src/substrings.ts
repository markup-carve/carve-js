/** So many of the longest patterns are searched one by one, which needs no memory for them. */
const SINGLE = 16

/** The members of `patterns` that stand in `text`, in time near linear in the length of all of them. */
export function substringsIn(text: string, patterns: ReadonlySet<string>): Set<string> {
  const byLength = [...patterns].filter(({ length }) => length <= text.length).sort((a, b) => b.length - a.length)
  const found = new Set(byLength.slice(0, SINGLE).filter((pattern) => text.includes(pattern)))
  const others = byLength.slice(SINGLE)
  if (others.length === 0) return found
  const trie = new Trie(others.reduce((sum, { length }) => sum + length, 1))
  const ends = others.map((pattern) => trie.add(pattern))
  const seen = trie.statesIn(text)
  for (const [at, pattern] of others.entries()) if (seen[ends[at] ?? 0] === 1) found.add(pattern)
  return found
}

/** One more than the largest UTF-16 unit: a state and a unit make one key. */
const UNITS = 0x10000

/** An Aho-Corasick automaton. State 0 is the start, and a state has a higher number than the one before it. */
class Trie {
  private readonly next = new Map<number, number>()
  private count = 1
  /** The state before each state, the unit that leads from there and the length of its word. */
  private readonly before: Int32Array
  private readonly units: Uint16Array
  private readonly lengths: Int32Array

  constructor(size: number) {
    this.before = new Int32Array(size)
    this.units = new Uint16Array(size)
    this.lengths = new Int32Array(size)
  }

  /** Adds `word` and returns the state at its end. */
  add(word: string): number {
    let state = 0
    for (let at = 0; at < word.length; at++) {
      const unit = word.charCodeAt(at)
      let after = this.next.get(state * UNITS + unit)
      if (after === undefined) {
        after = this.count++
        this.next.set(state * UNITS + unit, after)
        this.before[after] = state
        this.units[after] = unit
        this.lengths[after] = at + 1
      }
      state = after
    }
    return state
  }

  /** A 1 for each state whose word stands in `text`. */
  statesIn(text: string): Uint8Array {
    const { lengths } = this
    const order = Int32Array.from({ length: this.count }, (_, state) => state)
      .sort((a, b) => (lengths[a] ?? 0) - (lengths[b] ?? 0))
    const shorter = this.fallbacks(order)
    const seen = new Uint8Array(this.count)
    seen[0] = 1
    let state = 0
    for (let at = 0; at < text.length; at++) {
      state = this.step(state, text.charCodeAt(at), shorter)
      seen[state] = 1
    }
    // The end of a word that stands in the text also ends its shorter ones.
    for (const longer of order.reverse()) if (seen[longer] === 1) seen[shorter[longer] ?? 0] = 1
    return seen
  }

  private step(from: number, unit: number, shorter: Int32Array): number {
    let state = from
    for (;;) {
      const after = this.next.get(state * UNITS + unit)
      if (after !== undefined) return after
      if (state === 0) return 0
      state = shorter[state] ?? 0
    }
  }

  /** For each state the one of the longest proper end of its word. `order` has the states by the length of their words. */
  private fallbacks(order: Int32Array): Int32Array {
    const shorter = new Int32Array(this.count)
    for (const state of order) {
      const before = this.before[state] ?? 0
      if (before !== 0) shorter[state] = this.step(shorter[before] ?? 0, this.units[state] ?? 0, shorter)
    }
    return shorter
  }
}
