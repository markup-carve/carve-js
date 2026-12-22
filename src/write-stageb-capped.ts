// C2-I-118, C2-W-088: take several identical capped-opener kind rescue rounds per parse.
import { pushAll } from './arrays.ts'
import { BRACKET_OPEN } from './write-tables.ts'
import { forEachSlot, type Node, type TextNode } from './ast.ts'
import type { Check } from './write-check.ts'
import type { SavedGroup } from './write-repair-group.ts'
import type { Writer } from './write-state.ts'

type Escape = [TextNode, number]
type Jump = 'kept' | 'moved' | 'stayed' | 'refused'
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

/** The bracket positions that successive rounds could ask for in each reported capped run. */
class CappedRuns {
  private readonly runs: readonly { node: TextNode, offsets: readonly number[] }[]

  private constructor(runs: readonly { node: TextNode, offsets: readonly number[] }[]) {
    this.runs = runs
  }

  static from(w: Writer, failed: Check): CappedRuns | null {
    if (failed.escapes.length === 0 || failed.forms.length + failed.retracted.length > 0) return null
    const runs: { node: TextNode, offsets: number[] }[] = []
    for (const [node, opener] of failed.escapes) {
      const recorded = failed.capped.find(([text, at]) => text === node && at === opener)
      if (recorded === undefined) return null
      const next = failed.escapes.filter(([text, at]) => text === node && at > opener)
        .reduce((end, [, at]) => Math.min(end, at), recorded[2])
      const held = new Set(w.escapes.get(node))
      const offsets = [opener]
      for (let at = node.value.indexOf(BRACKET_OPEN, opener + 1); at >= 0 && at < next; at = node.value.indexOf(BRACKET_OPEN, at + 1)) {
        if (!held.has(at)) offsets.push(at)
      }
      runs.push({ node, offsets })
    }
    return new CappedRuns(runs)
  }

  get longest(): number {
    let longest = 0
    for (const { offsets } of this.runs) longest = Math.max(longest, offsets.length)
    return longest
  }

  round(at: number): Escape[] {
    const escapes: Escape[] = []
    for (const { node, offsets } of this.runs) {
      const offset = offsets[at]
      if (offset !== undefined) escapes.push([node, offset])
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
    if (wanted.length === 0 || failed.escapes.length !== wanted.length ||
      failed.forms.length + failed.retracted.length > 0 ||
      !failed.escapes.every(([node, offset]) => wanted.some(([other, at]) => node === other && offset === at))) return false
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

/** A jump is kept only after a parse proves the following round has exactly the same request. */
export class CappedKindRescue {
  private wait = 0
  private backoff = 1
  private readonly w: Writer
  private readonly group: readonly Node[]
  private readonly ops: CappedOps

  constructor(w: Writer, group: readonly Node[], ops: CappedOps) {
    this.w = w
    this.group = group
    this.ops = ops
  }

  ahead(failed: Check): Jump {
    if (this.wait > 0) {
      this.wait--
      return 'stayed'
    }
    const runs = CappedRuns.from(this.w, failed)
    if (runs === null || runs.longest < 2) return 'stayed'
    const saved = this.ops.save()
    let good = 0
    let step = 2
    while (good + 2 <= runs.longest) {
      const to = Math.min(good + step, runs.longest)
      if (to < good + 2) break
      runs.place(this.ops, good, to)
      const trial = this.ops.trial()
      if (trial === null) return 'refused'
      if (trial.readsBack) {
        const result = this.settle(runs, good, to)
        if (result !== 'stayed') return result
        break
      }
      if (runs.asksRound(this.w, this.group, trial.failed, to, this.ops)) {
        good = to
        step *= 2
        continue
      }
      runs.place(this.ops, to, good)
      step = Math.floor((to - good) / 2)
    }
    if (good === 0) {
      this.ops.restore(saved)
      this.wait = this.backoff
      this.backoff *= 2
      return 'stayed'
    }
    runs.place(this.ops, good, good + 1)
    this.backoff = 1
    return 'moved'
  }

  /** A successful large jump is bisected to the first round that reads back. */
  private settle(runs: CappedRuns, good: number, to: number): Jump {
    let low = good + 1
    let high = to
    let placed = to
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      runs.place(this.ops, placed, middle)
      placed = middle
      const trial = this.ops.trial()
      if (trial === null) return 'refused'
      if (trial.readsBack) high = middle
      else low = middle + 1
    }
    runs.place(this.ops, placed, low)
    const exact = this.ops.trial()
    if (exact === null) return 'refused'
    if (exact.readsBack) return 'kept'
    runs.place(this.ops, low, to)
    const all = this.ops.trial()
    if (all === null) return 'refused'
    if (all.readsBack) return 'kept'
    runs.place(this.ops, to, good)
    return 'stayed'
  }
}
