// Bounds the attempts of a fix that withhold incomplete rules.
import { type Candidate } from './fix-verify.ts'

/** The attempts that may end with an incomplete rule still being fixed in the last pass. After them the whole rule is withheld. */
const UNFINISHED_ROUNDS = 3

/** The attempts that withhold the edits of incomplete rules; after them each such rule is withheld as a whole. */
const INCOMPLETE_ROUNDS = 20

/** Withholds an incomplete rule as a whole where its edits would take ever more attempts, as many as the document has parts. */
export class RuleLimit {
  readonly #unfinished = new Map<string, number>()
  #rounds = 0

  /** The rules to withhold as a whole. `last` holds the edits of the last allowed pass, or is undefined where the attempt ended before it. */
  exhausted(last: readonly Candidate[] | undefined, incomplete: ReadonlySet<string>): string[] {
    if (++this.#rounds >= INCOMPLETE_ROUNDS) return [...incomplete]
    // Another rule can be incomplete only because this one is, so it does not count.
    const unfinished = new Set(last?.map((candidate) => candidate.rule))
    return [...incomplete].filter((rule) => {
      if (!unfinished.has(rule)) return false
      const count = (this.#unfinished.get(rule) ?? 0) + 1
      this.#unfinished.set(rule, count)
      return count >= UNFINISHED_ROUNDS
    })
  }
}
