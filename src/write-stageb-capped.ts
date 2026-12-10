// C2-I-118, C2-W-088: take several identical capped-opener kind rescue rounds per parse.
import { forEachSlot, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { writeBlocks } from './write-block-sequence.ts'
import type { Check } from './write-check.ts'
import { parseChunk } from './write-check.ts'
import { addEscapes } from './write-layout-sidecar.ts'
import { groupEqual } from './write-plan-readback.ts'
import { compareGroup, dropEscapes, restoreGroup, saveGroup } from './write-repair-group.ts'
import { resetLines } from './write-repair-state.ts'
import type { Writer } from './write-state.ts'

type Escape = [TextNode, number]
type Jump = 'kept' | 'moved' | 'stayed' | 'refused'
type Trial = { readsBack: true } | { readsBack: false, failed: Check }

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
      for (let at = node.value.indexOf('[', opener + 1); at >= 0 && at < next; at = node.value.indexOf('[', at + 1)) {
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

  place(w: Writer, from: number, to: number): void {
    const moved: Escape[] = []
    for (let at = Math.min(from, to); at < Math.max(from, to); at++) moved.push(...this.round(at))
    if (to > from) addEscapes(w, moved)
    else dropEscapes(w, moved)
  }

  /** The trial must ask for precisely round `at`, including what adding its request actually places. */
  asksRound(w: Writer, group: readonly Node[], failed: Check, at: number,
    addRequested: (failed: Check) => boolean): boolean {
    const wanted = this.round(at)
    if (wanted.length === 0 || failed.escapes.length !== wanted.length ||
      failed.forms.length + failed.retracted.length > 0 ||
      !failed.escapes.every(([node, offset]) => wanted.some(([other, at]) => node === other && offset === at))) return false
    const saved = saveGroup(w, group.length)
    const before = escapeCount(w, group)
    addRequested(failed)
    const exact = escapeCount(w, group) === before + wanted.length
    restoreGroup(w, saved)
    return exact
  }
}

function escapeCount(w: Writer, group: readonly Node[]): number {
  let count = 0
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') count += w.escapes.get(node)?.length ?? 0
    forEachSlot(node, (children) => pending.push(...children))
  }
  return count
}

/** A jump is kept only after a parse proves the following round has exactly the same request. */
export class CappedKindRescue {
  private wait = 0
  private backoff = 1
  private readonly w: Writer
  private readonly document: DocumentNode
  private readonly group: readonly Node[]
  private readonly lead: boolean
  private readonly withinBudget: () => boolean
  private readonly addRequested: (failed: Check) => boolean

  constructor(w: Writer, document: DocumentNode, group: readonly Node[], lead: boolean,
    withinBudget: () => boolean, addRequested: (failed: Check) => boolean) {
    this.w = w
    this.document = document
    this.group = group
    this.lead = lead
    this.withinBudget = withinBudget
    this.addRequested = addRequested
  }

  ahead(failed: Check): Jump {
    if (this.wait > 0) {
      this.wait--
      return 'stayed'
    }
    const runs = CappedRuns.from(this.w, failed)
    if (runs === null || runs.longest < 2) return 'stayed'
    const saved = saveGroup(this.w, this.group.length)
    let good = 0
    let step = 2
    while (good + 2 <= runs.longest) {
      const to = Math.min(good + step, runs.longest)
      if (to < good + 2) break
      runs.place(this.w, good, to)
      const trial = this.trial()
      if (trial === null) return 'refused'
      if (trial.readsBack) {
        const result = this.settle(runs, good, to)
        if (result !== 'stayed') return result
        break
      }
      if (runs.asksRound(this.w, this.group, trial.failed, to, this.addRequested)) {
        good = to
        step *= 2
        continue
      }
      runs.place(this.w, to, good)
      step = Math.floor((to - good) / 2)
    }
    if (good === 0) {
      restoreGroup(this.w, saved)
      this.wait = this.backoff
      this.backoff *= 2
      return 'stayed'
    }
    runs.place(this.w, good, good + 1)
    this.backoff = 1
    return 'moved'
  }

  private trial(): Trial | null {
    resetLines(this.w)
    writeBlocks(this.w, this.group, '', 0, false)
    if (!this.withinBudget()) return null
    const source = `${this.lead ? '' : '\n'}${this.w.lines.join('\n')}\n`
    const parsed = parseChunk(this.w, source)
    if (groupEqual(this.w, this.group, parsed.children)) {
      this.w.parsed = parsed
      return { readsBack: true }
    }
    return { readsBack: false, failed: compareGroup(this.w, this.document, this.group, this.lead, true, parsed, true) }
  }

  /** A successful large jump is bisected to the first round that reads back. */
  private settle(runs: CappedRuns, good: number, to: number): Jump {
    let low = good + 1
    let high = to
    let placed = to
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      runs.place(this.w, placed, middle)
      placed = middle
      const trial = this.trial()
      if (trial === null) return 'refused'
      if (trial.readsBack) high = middle
      else low = middle + 1
    }
    runs.place(this.w, placed, low)
    const exact = this.trial()
    if (exact === null) return 'refused'
    if (exact.readsBack) return 'kept'
    runs.place(this.w, low, to)
    const all = this.trial()
    if (all === null) return 'refused'
    if (all.readsBack) return 'kept'
    runs.place(this.w, to, good)
    return 'stayed'
  }
}
