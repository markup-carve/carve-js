// C2-W-146: an escaped angle can turn the preceding equals sign into a highlight
// delimiter. Each tag exposes its neighbor in the next round. Re-running the full
// pair scan for each exposure would be quadratic, including for a shared closer.
import { highlightStep } from './pair-marks.ts'

// Source positions are unsigned 32-bit offsets. Four-way radix levels
// give every activation, removal and reported match the same bounded path.
const LEVELS = 16
const WIDTH = 4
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
  private readonly levels: Transition[][] = Array.from({ length: LEVELS + 1 }, () => [])
  private readonly matches: number[] = []

  constructor(text: string, run: { start: number, before: string, after: string }, tags: ReadonlyMap<number, number>) {
    // Replacing the angle by a backslash gives the future neighbor without
    // shifting any offsets. A still-bare angle blocks the sign until it changes.
    const masked = run.before + text.replaceAll('=<', '=\\') + run.after
    for (let i = text.indexOf('='); i >= 0; i = text.indexOf('=', i + 1)) {
      const after = text[i + 1] === '<' ? tags.get(run.start + i + 1) : 0
      if (after !== undefined) this.schedule(masked, run.before.length + i, run.start + i, after + 1)
    }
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
    for (const level of this.levels) {
      const prior = level[slot] ?? INACTIVE
      if (prior[0] === step[0] && prior[1] === step[1]) break
      level[slot] = step
      slot >>>= 2
      let empty = EMPTY
      let pending = KEEP
      for (let i = 0; i < WIDTH; i++) {
        const child = level[slot * WIDTH + i] ?? INACTIVE
        empty = advance(empty, child)
        pending = advance(pending, child)
      }
      step = [empty, pending]
    }
  }

  private visit(level: number, index: number, pending: number): number {
    const result = advance(pending, this.levels[level]?.[index] ?? INACTIVE)
    if (result !== REPORT) return result
    if (level === 0) {
      this.matches.push(pending)
      return EMPTY
    }
    for (let i = 0; i < WIDTH; i++) pending = this.visit(level - 1, index * WIDTH + i, pending)
    return pending
  }

  // Sort distinct arrival rounds in four byte passes, including nested
  // tag chains whose innermost angle is exposed first.
  private events(): number[] {
    let order = [...this.arrivals.keys()]
    if (order.length < 2) return order
    for (let shift = 0; shift < 32; shift += 8) {
      const buckets: number[][] = []
      for (const round of order) (buckets[(round >>> shift) & 255] ??= []).push(round)
      order = buckets.flat()
    }
    return order
  }

  *requests(): Generator<[number, number]> {
    // Distinct runs can start late on a line. Jump over idle rounds.
    const events = this.events()
    let next = 0
    let round = 0
    while (next < events.length || this.matches.length > 0) {
      round = this.matches.length > 0 ? round + 1 : events[next] ?? round + 1
      if (round === events[next]) next++
      for (const slot of this.arrivals.get(round) ?? []) this.update(slot, this.signs[slot]?.step ?? INACTIVE)
      this.matches.length = 0
      this.visit(LEVELS, 0, EMPTY)
      for (const slot of this.matches) {
        const sign = this.signs[slot]
        if (sign) yield [sign.at, round]
        this.update(slot, INACTIVE)
      }
    }
  }
}
