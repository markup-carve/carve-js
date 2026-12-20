// C2-W-146: an escaped angle can turn the preceding equals sign into a highlight
// delimiter. Each tag exposes its neighbor in the next round. Re-running the full
// pair scan for each exposure would be quadratic, including for a shared closer.
import { highlightStep } from './pair-marks.ts'

const EMPTY = -1
const KEEP = -2
const REPORT = -3

// For each possible incoming state, store the outgoing opener index or a sentinel.
// REPORT means the interval must be visited to collect the actual openers.
type Transition = readonly [empty: number, pending: number]
const INACTIVE: Transition = [EMPTY, KEEP]

function advance(state: number, step: Transition): number {
  if (state === REPORT) return REPORT
  const next = state === EMPTY ? step[0] : step[1]
  return next === KEEP ? state : next
}

interface Delimiter {
  at: number
  step: Transition
}

export class HighlightRounds {
  private readonly signs: Delimiter[] = []
  private readonly arrivals = new Map<number, number[]>()
  private readonly tree: Transition[]
  private readonly base: number
  private readonly matches: number[] = []

  constructor(text: string, run: { start: number, before: string, after: string }, tags: ReadonlyMap<number, number>) {
    // Replacing the angle by a backslash gives the future neighbor without
    // shifting any offsets. A still-bare angle blocks the sign until it changes.
    const masked = run.before + text.replaceAll('=<', '=\\') + run.after
    for (let i = text.indexOf('='); i >= 0; i = text.indexOf('=', i + 1)) {
      const after = text[i + 1] === '<' ? tags.get(run.start + i + 1) : 0
      if (after !== undefined) this.schedule(masked, run.before.length + i, run.start + i, after + 1)
    }
    this.base = 2 ** Math.ceil(Math.log2(Math.max(1, this.signs.length)))
    this.tree = Array<Transition>(2 * this.base).fill(INACTIVE)
  }

  private schedule(text: string, index: number, at: number, round: number): void {
    const role = highlightStep(text, index)
    if (!role) return
    const slot = this.signs.length
    const close = role.reports ? REPORT : EMPTY
    this.signs.push({ at, step: [role.opens ? slot : EMPTY, role.closes ? close : KEEP] })
    const arriving = this.arrivals.get(round)
    if (arriving) arriving.push(slot)
    else this.arrivals.set(round, [slot])
  }

  private update(slot: number, step: Transition): void {
    let index = slot + this.base
    this.tree[index] = step
    while (index > 1) {
      index = Math.floor(index / 2)
      const left = this.tree[index * 2] ?? INACTIVE
      const right = this.tree[index * 2 + 1] ?? INACTIVE
      this.tree[index] = [advance(left[0], right), advance(left[1], right)]
    }
  }

  private visit(index: number, pending: number): number {
    const result = advance(pending, this.tree[index] ?? INACTIVE)
    if (result !== REPORT) return result
    if (index >= this.base) {
      this.matches.push(pending)
      return EMPTY
    }
    return this.visit(index * 2 + 1, this.visit(index * 2, pending))
  }

  *requests(): Generator<[number, number]> {
    // Distinct runs can start late on a line. Jump over idle rounds.
    const events = [...this.arrivals.keys()].sort((a, b) => a - b)
    let next = 0
    let round = 0
    while (next < events.length || this.matches.length > 0) {
      round = this.matches.length > 0 ? round + 1 : events[next] ?? round + 1
      if (round === events[next]) next++
      for (const slot of this.arrivals.get(round) ?? []) this.update(slot, this.signs[slot]?.step ?? INACTIVE)
      this.matches.length = 0
      this.visit(1, EMPTY)
      for (const slot of this.matches) {
        const sign = this.signs[slot]
        if (sign) yield [sign.at, round]
        this.update(slot, INACTIVE)
      }
    }
  }
}
