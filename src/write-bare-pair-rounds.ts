// C2-W-146: an escaped angle can turn the preceding equals sign into a highlight
// delimiter. Each tag exposes its neighbor in the next round. Re-running the full
// pair scan for each exposure would be quadratic, including for a shared closer.
import { barePairStep, doubleTildeHead, isEdgeSpaceAt, type ScheduledMark } from './pair-marks.ts'

// Source positions are unsigned 32-bit offsets. Four-way radix levels
// give every activation, removal and reported match the same bounded path.
const LEVELS = 16
const WIDTH = 4
const EMPTY = -1
const KEEP = -2
const REPORT = -3
// The loose double-tilde scan consumes a closer even for an invalid opener.
const INVALID = -4

// For each possible incoming state, store the outgoing opener index or a sentinel.
// REPORT means the interval must be visited to collect the actual openers.
type Transition = readonly [empty: number, pending: number, invalid: number]
const INACTIVE: Transition = [EMPTY, KEEP, INVALID]

function advance(state: number, step: Transition): number {
  if (state === REPORT) return REPORT
  const next = state === EMPTY ? step[0] : state === INVALID ? step[2] : step[1]
  return next === KEEP ? state : next
}

interface Delimiter {
  at: number
  step: Transition
  tildes?: TildeRun
}

// A loose double opener consumes two marks and searches for its closer
// after at least one content character. Within a run, every five tildes
// therefore consume a whole invalid pair. Only its last two can ever open
// a reported pair, and escaping them leaves the shorter prefix in place.
class TildeRun {
  private readonly head: ReturnType<typeof doubleTildeHead>
  private readonly start: number
  private readonly slot: number
  private width: number
  private trailingSpace: boolean

  constructor(text: string, index: number, width: number, start: number, slot: number) {
    this.head = doubleTildeHead(text, index)
    this.start = start
    this.slot = slot
    this.width = width
    this.trailingSpace = isEdgeSpaceAt(text, index + width)
  }

  private opener(width: number): number {
    const left = width % 5
    if (left < 2) return EMPTY
    if (left !== 2 || this.trailingSpace || (this.width === 2 && this.head.protectedHead)) return INVALID
    return this.slot
  }

  delimiter(): Delimiter {
    const at = this.start + this.width - 2
    const empty = this.opener(this.width)
    // An escaped or space-preceded closer skips two marks. The next
    // closer in the run consumes the opener without reporting a pair.
    const consumed = this.head.closes ? 2 : 4
    const rest = this.opener(this.width - consumed)
    const reports = this.head.closes && this.head.reports
    const step: Transition = this.width < consumed ? [empty, KEEP, INVALID] : [empty, reports ? REPORT : rest, rest]
    return { at, step, tildes: this }
  }

  shorten(): Delimiter | undefined {
    this.width -= 2
    this.trailingSpace = false
    return this.width < 2 ? undefined : this.delimiter()
  }
}

export class BarePairRounds {
  private readonly signs: Delimiter[] = []
  private readonly eventsByRound = new Map<number, number[]>()
  private readonly levels: Transition[][] = Array.from({ length: LEVELS + 1 }, () => [])
  private readonly matches: number[] = []

  private readonly mark: ScheduledMark

  constructor(mark: ScheduledMark, text: string, run: { start: number, before: string, after: string },
    starts: ReadonlyMap<number, number>) {
    this.mark = mark
    if (mark === '~~') {
      for (const match of text.matchAll(/~{2,}/g)) {
        const slot = this.signs.length
        const runAt = run.start + match.index
        this.signs.push(new TildeRun(text, match.index, match[0].length, runAt, slot).delimiter())
        this.event(1, slot)
      }
      return
    }
    // Replacing the angle by a backslash gives the future neighbor without
    // shifting any offsets. A still-bare angle blocks the sign until it changes.
    const masked = mark !== '=' ? text : run.before + text.replaceAll('=<', '=\\') + run.after
    const shift = mark === '=' ? run.before.length : 0
    for (let i = text.indexOf(mark); i >= 0; i = text.indexOf(mark, i + mark.length)) {
      const after = mark === '=' && text[i + 1] === '<' ? starts.get(run.start + i + 1) : 0
      if (after === undefined) continue
      const at = run.start + i
      this.schedule(masked, shift + i, at, after + 1, mark === '~' ? starts.get(at) : undefined)
    }
  }

  private schedule(text: string, index: number, at: number, round: number, removed?: number): void {
    if (this.mark === '~~') return
    const role = barePairStep(text, index, this.mark)
    if (!role) return
    const slot = this.signs.length
    const close = role.reports ? REPORT : EMPTY
    this.signs.push({ at, step: [role.opens ? slot : EMPTY, role.closes ? close : KEEP, role.closes ? EMPTY : INVALID] })
    this.event(round, slot)
    // An escaped double tilde stops being a possible single closer only
    // after the round that requested it. Encode removal as a negative slot.
    if (removed !== undefined) this.event(removed + 1, -slot - 1)
  }

  private event(round: number, slot: number): void {
    const arriving = this.eventsByRound.get(round)
    if (arriving) arriving.push(slot)
    else this.eventsByRound.set(round, [slot])
  }

  private update(slot: number, step: Transition): void {
    for (const level of this.levels) {
      const prior = level[slot] ?? INACTIVE
      if (prior[0] === step[0] && prior[1] === step[1] && prior[2] === step[2]) break
      level[slot] = step
      slot >>>= 2
      let empty = EMPTY
      let pending = KEEP
      let invalid = INVALID
      for (let i = 0; i < WIDTH; i++) {
        const child = level[slot * WIDTH + i] ?? INACTIVE
        empty = advance(empty, child)
        pending = advance(pending, child)
        invalid = advance(invalid, child)
      }
      step = [empty, pending, invalid]
    }
  }

  private visit(level: number, index: number, pending: number): number {
    const result = advance(pending, this.levels[level]?.[index] ?? INACTIVE)
    if (result !== REPORT) return result
    if (level === 0) {
      this.matches.push(pending)
      // A reported closer and a discarded closer leave the same suffix.
      return this.signs[index]?.step[2] ?? EMPTY
    }
    for (let i = 0; i < WIDTH; i++) pending = this.visit(level - 1, index * WIDTH + i, pending)
    return pending
  }

  // Sort distinct arrival rounds in four byte passes, including nested
  // tag chains whose innermost angle is exposed first.
  private events(): number[] {
    let order = [...this.eventsByRound.keys()]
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
      for (const slot of this.eventsByRound.get(round) ?? []) {
        if (slot < 0) this.update(-slot - 1, INACTIVE)
        else this.update(slot, this.signs[slot]?.step ?? INACTIVE)
      }
      this.matches.length = 0
      this.visit(LEVELS, 0, EMPTY)
      yield* this.takeMatches(round)
    }
  }

  private *takeMatches(round: number): Generator<[number, number]> {
    for (const slot of this.matches) {
      const sign = this.signs[slot]
      if (sign) for (let i = 0; i < this.mark.length; i++) yield [sign.at + i, round]
      const rest = sign?.tildes?.shorten()
      if (rest) this.signs[slot] = rest
      this.update(slot, rest?.step ?? INACTIVE)
    }
  }
}
