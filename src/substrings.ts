/** The members of `patterns` that stand in `text`, in time linear in the length of all of them (Aho-Corasick). */
export function substringsIn(text: string, patterns: ReadonlySet<string>): Set<string> {
  const trie = new Trie()
  const ends = [...patterns].map((pattern) => [pattern, trie.add(pattern)] as const)
  const seen = trie.statesIn(text)
  return new Set(ends.flatMap(([pattern, end]) => seen.has(end) ? [pattern] : []))
}

/** One more than the largest UTF-16 unit: a state and a unit make one key. */
const UNITS = 0x10000

class Trie {
  private readonly next = new Map<number, number>()
  /** The state before each state, and the unit that leads from there. A state comes behind the one before it. */
  private readonly from: { state: number, unit: number }[] = [{ state: 0, unit: 0 }]

  /** Adds `word` and returns the state at its end. */
  add(word: string): number {
    let state = 0
    for (let at = 0; at < word.length; at++) {
      const unit = word.charCodeAt(at)
      let after = this.next.get(state * UNITS + unit)
      if (after === undefined) {
        after = this.from.length
        this.next.set(state * UNITS + unit, after)
        this.from.push({ state, unit })
      }
      state = after
    }
    return state
  }

  /** The states whose word stands in `text`. */
  statesIn(text: string): Set<number> {
    const { order, shorter } = this.fallbacks()
    const seen = new Set([0])
    let state = 0
    for (let at = 0; at < text.length; at++) {
      state = this.step(state, text.charCodeAt(at), shorter)
      seen.add(state)
    }
    // The end of a word that stands in the text also ends its shorter ones.
    for (const longer of order.reverse()) if (seen.has(longer)) seen.add(shorter[longer] ?? 0)
    return seen
  }

  private step(from: number, unit: number, shorter: readonly number[]): number {
    let state = from
    for (;;) {
      const after = this.next.get(state * UNITS + unit)
      if (after !== undefined) return after
      if (state === 0) return 0
      state = shorter[state] ?? 0
    }
  }

  /** For each state the one of the longest proper end of its word, and the states by the length of their words. */
  private fallbacks(): { order: number[], shorter: number[] } {
    const shorter = [0]
    const lengths = [0]
    const byLength: number[][] = []
    for (const [state, { state: before }] of this.from.entries()) {
      if (state === 0) continue
      const length = (lengths[before] ?? 0) + 1
      lengths[state] = length
      const same = byLength[length] ??= []
      same.push(state)
    }
    const order = byLength.flat()
    for (const state of order) {
      const { state: before, unit } = this.from[state] ?? { state: 0, unit: 0 }
      shorter[state] = before === 0 ? 0 : this.step(shorter[before] ?? 0, unit, shorter)
    }
    return { order, shorter }
  }
}
