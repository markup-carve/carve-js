// C2-I-118, C2-W-088: take several kind rescue rounds per parse where the coming rounds are known.
import { maxOf, pushAll } from './arrays.ts'
import { forEachSlot, type Node } from './ast.ts'
import { pastCapBrackets } from './write-check-brackets.ts'
import type { Check } from './write-check.ts'
import type { SavedGroup } from './write-repair-group.ts'
import { LEAST_ROUNDS, Places, RoundHistory, type Escape, type Phase } from './write-stageb-walk.ts'
import type { Writer } from './write-state.ts'

type Settled = 'kept' | 'stayed' | 'refused'
type Jump = Settled | 'moved'
export type CappedTrial = { readsBack: true } | { readsBack: false, failed: Check }

/** Writer operations supplied by Stage B, keeping the jump algorithm outside its runtime import cycle. */
export interface CappedOps {
  save(): SavedGroup
  restore(saved: SavedGroup): void
  add(escapes: readonly Escape[]): void
  drop(escapes: readonly Escape[]): void
  trial(): CappedTrial | null
  addRequested(failed: Check): boolean
}

/** The escapes the coming rounds ask for: round `k` takes the next one of each list of phase `k % phases.length`. */
class PredictedRounds {
  private readonly phases: readonly Phase[]
  /** The rounds a jump may place at once. */
  readonly longest: number

  constructor(phases: readonly Phase[], longest: number) {
    this.phases = phases
    this.longest = longest
  }

  /** The brackets that the coming rounds ask for in each reported capped run. */
  static capped(history: RoundHistory, failed: Check): PredictedRounds | null {
    if (failed.escapes.length === 0 || failed.forms.length + failed.retracted.length > 0) return null
    const asked = new Places(failed.escapes)
    const runs: (readonly Escape[])[] = []
    for (const [node, opener] of failed.escapes) {
      const recorded = failed.capped.find(([text, at]) => text === node && at === opener)
      if (recorded === undefined) return null
      const next = failed.escapes.filter(([text, at]) => text === node && at > opener)
        .reduce((end, [, at]) => Math.min(end, at), recorded[2])
      runs.push(history.run([node, opener], next, asked))
    }
    const longest = maxOf(runs.map((run) => run.length), 0)
    return longest < LEAST_ROUNDS ? null : new PredictedRounds([runs], longest)
  }

  /** The rounds of a walk. Its last one is left to the jump's own trial, which has to see the group ask for it. */
  static walk(history: RoundHistory): PredictedRounds | null {
    const walk = history.walk()
    return walk === null || walk.rounds < LEAST_ROUNDS ? null : new PredictedRounds(walk.phases, walk.rounds - 1)
  }

  get period(): number {
    return this.phases.length
  }

  round(at: number): Escape[] {
    const escapes: Escape[] = []
    for (const list of this.phases[at % this.period] ?? []) {
      const escape = list[Math.floor(at / this.period)]
      if (escape !== undefined) escapes.push(escape)
    }
    return escapes
  }

  place(ops: CappedOps, from: number, to: number): void {
    const moved: Escape[] = []
    for (let at = Math.min(from, to); at < Math.max(from, to); at++) pushAll(moved, this.round(at))
    if (to > from) ops.add(moved)
    else ops.drop(moved)
  }

  /** The trial must ask for precisely round `at`, including what adding its request actually places. */
  asksRound(w: Writer, group: readonly Node[], failed: Check, at: number, ops: CappedOps): boolean {
    const wanted = this.round(at)
    const places = new Places(wanted)
    if (wanted.length === 0 || failed.escapes.length !== wanted.length ||
      failed.forms.length + failed.retracted.length > 0 ||
      !failed.escapes.every((escape) => places.has(escape))) return false
    const saved = ops.save()
    const before = escapeCount(w, group)
    ops.addRequested(failed)
    const exact = escapeCount(w, group) === before + wanted.length
    ops.restore(saved)
    return exact
  }
}

function escapeCount(w: Writer, group: readonly Node[]): number {
  let count = 0
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') count += w.escapes.get(node)?.length ?? 0
    forEachSlot(node, (children) => pushAll(pending, children))
  }
  return count
}

/** After a jump that did not hold, the next one waits twice as many rounds, so failed jumps cost a bounded share. */
class Turns {
  private wait = 0
  private backoff = 1

  due(): boolean {
    if (this.wait === 0) return true
    this.wait--
    return false
  }

  missed(): void {
    this.wait = this.backoff
    this.backoff *= 2
  }

  held(): void {
    this.backoff = 1
  }
}

/** A jump is kept only after a parse proves the following round has exactly the same request. */
export class CappedKindRescue {
  private readonly cappedTurns = new Turns()
  private readonly walkTurns = new Turns()
  private readonly w: Writer
  private readonly group: readonly Node[]
  private readonly ops: CappedOps
  private readonly history: RoundHistory

  constructor(w: Writer, group: readonly Node[], ops: CappedOps) {
    this.w = w
    this.group = group
    this.ops = ops
    this.history = new RoundHistory(w, group)
  }

  ahead(failed: Check): Jump {
    this.history.push(failed)
    const mayWalk = this.walkTurns.due()
    if (this.cappedTurns.due()) {
      const capped = PredictedRounds.capped(this.history, failed)
      if (capped !== null) return this.taken(capped, this.cappedTurns)
    }
    const walk = mayWalk ? PredictedRounds.walk(this.history) : null
    if (walk?.asksRound(this.w, this.group, failed, 0, this.ops) !== true) return 'stayed'
    return this.taken(walk, this.walkTurns)
  }

  /** The last resort where the rounds ask for nothing more: false where no brackets nest past the cap. */
  passCap(): boolean {
    const brackets = pastCapBrackets(this.w, this.group)
    this.ops.add(brackets)
    return brackets.length > 0
  }

  private taken(rounds: PredictedRounds, turns: Turns): Jump {
    const jump = this.jump(rounds)
    if (jump === 'stayed') turns.missed()
    if (jump !== 'moved') return jump
    turns.held()
    return jump
  }

  private jump(rounds: PredictedRounds): Jump {
    const good = this.roundsAhead(rounds)
    if (typeof good === 'string') return good
    if (good === 0) return 'stayed'
    rounds.place(this.ops, good, good + 1)
    this.history.restart(rounds.round(good))
    return 'moved'
  }

  /**
   * The rounds placed so far, where the parse with them asks for the next one. The comparison of a rejected trial
   * counts repair attempts too, so the whole state comes back.
   */
  private roundsAhead(rounds: PredictedRounds): number | 'kept' | 'refused' {
    let good = 0
    let step = 2
    let limit = rounds.longest
    while (good < limit) {
      const kept = this.ops.save()
      const to = Math.min(good + step, limit)
      const tried = this.tryRounds(rounds, good, to)
      if (tried === 'kept' || tried === 'refused') return tried
      if (tried === 'asked') {
        good = to
        step *= 2
        continue
      }
      this.ops.restore(kept)
      limit = to - 1
      step = Math.ceil((limit - good) / 2)
    }
    return good
  }

  /** Places the rounds from `good` to `to`: `asked` where the parse with them asks for round `to`. */
  private tryRounds(rounds: PredictedRounds, good: number, to: number): Settled | 'asked' | 'rejected' {
    rounds.place(this.ops, good, to)
    const trial = this.ops.trial()
    if (trial === null) return 'refused'
    if (trial.readsBack) return this.settle(rounds, good, to)
    return rounds.asksRound(this.w, this.group, trial.failed, to, this.ops) ? 'asked' : 'rejected'
  }

  /** A successful large jump is bisected to the first round that reads back. */
  private settle(rounds: PredictedRounds, good: number, to: number): Settled {
    const first = this.firstReadBack(rounds, good, to)
    if (first === null) return 'refused'
    const keep = this.confirmed(rounds, good, first)
    if (typeof keep === 'string') return keep
    rounds.place(this.ops, first, keep)
    const exact = this.ops.trial()
    if (exact === null) return 'refused'
    return exact.readsBack ? 'kept' : 'stayed'
  }

  /**
   * The first round behind `good` that reads back, left placed. A walk by turns reads back only behind whole periods,
   * so the search takes the counts that many rounds before `to`.
   */
  private firstReadBack(rounds: PredictedRounds, good: number, to: number): number | null {
    let low = 0
    let high = Math.floor((to - good - 1) / rounds.period)
    const least = to - high * rounds.period
    let placed = to
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      const count = least + middle * rounds.period
      rounds.place(this.ops, placed, count)
      placed = count
      const trial = this.ops.trial()
      if (trial === null) return null
      if (trial.readsBack) high = middle
      else low = middle + 1
    }
    const found = least + low * rounds.period
    rounds.place(this.ops, placed, found)
    return found
  }

  /** The first of the rounds up to `found` that reads back, where the one before it asks as foretold. */
  private confirmed(rounds: PredictedRounds, good: number, found: number): number | 'refused' | 'stayed' {
    let keep = found
    while (keep > good + 1) {
      rounds.place(this.ops, keep, keep - 1)
      const before = this.ops.trial()
      if (before === null) return 'refused'
      if (!before.readsBack) {
        const asked = rounds.asksRound(this.w, this.group, before.failed, keep - 1, this.ops)
        rounds.place(this.ops, keep - 1, found)
        return asked ? keep : 'stayed'
      }
      keep--
    }
    rounds.place(this.ops, keep, found)
    return keep
  }
}
