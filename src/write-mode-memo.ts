// C2-W-010, C2-W-133: the modes in which a group is written after a loss (write-modes.ts) start from one state and mostly
// end in one of a few. A write notes the switches that decided something, and a mode that agrees with it on those takes
// its result. It is charged the parses a second write would make; where these could reach a limit, the group is written.
import type { TextNode } from './ast.ts'
import { restore, sameSnapshot, type Snapshot, snapshot } from './write-passes.ts'
import { chargeParse, chargeText } from './write-readback.ts'
import { WORK_FLOOR } from './write-repair-state.ts'
import type { WorkLog, Writer } from './write-state.ts'
import type { WriterPath, WriterRun, WriterStats } from './write.ts'

/** What a write adds to the caches that a later write of the group reads, by size: they only grow. */
type Growth = readonly number[]

interface ModeRecord {
  path: WriterPath
  /** The values of the switches, and those that decided something. */
  values: number
  effects: number
  start: Snapshot
  grown: Growth
  end: Snapshot
  linkPlaced: Map<TextNode, Set<number>>
  probes: Writer['probes']
  captions: [{ part: string }, string][]
  charges: WorkLog['charges']
  reserve: number
  rewritten: number
  stats: StatsChange
}

interface StatsChange {
  planned: number
  repaired: number
  reasons: [string, number][]
  work: [number, number][]
}

export type ModeMemo = ModeRecord[]

function growthOf(w: Pick<Writer, 'lostContent' | 'delimitedTables' | 'plainTitles'>): Growth {
  return [w.lostContent.size, w.delimitedTables.size, w.plainTitles?.size ?? 0]
}

function copyPlaced(placed: Map<TextNode, Set<number>>): Map<TextNode, Set<number>> {
  return new Map([...placed].map(([node, offsets]) => [node, new Set(offsets)]))
}

/** Runs `write`, which writes the group in the mode the switches hold, or puts the result of an equal write in its place. */
export function memoMode(w: Writer, run: WriterRun, memo: ModeMemo, write: () => void): void {
  const { switches } = w
  const values = switches.values()
  const start = snapshot(w)
  const grown = growthOf(w)
  const known = memo.find((record) => record.path === run.path && ((record.values ^ values) & record.effects) === 0 &&
    record.grown.every((size, at) => size === grown[at]) && sameSnapshot(record.start, start))
  if (known !== undefined && fits(w, known)) {
    replay(w, run.stats, known)
    return
  }
  const log: WorkLog = { charges: [], reserve: 0, unrepeatable: false }
  const { rewritten, spent, chars } = w.work
  const before = statsBefore(run.stats)
  w.work.log = log
  switches.tracked = true
  switches.effects = 0
  try {
    write()
  } finally {
    w.work.log = null
    switches.tracked = false
  }
  // A charge that counts twice for the budget has no place in the log.
  if (log.unrepeatable || w.work.spent - spent > w.work.chars - chars) return
  memo.push({
    path: run.path, values, effects: switches.effects, start, grown, end: snapshot(w), linkPlaced: copyPlaced(w.linkPlaced),
    probes: new Map(w.probes), captions: [...w.captionParts.values()].map((entry) => [entry, entry.part]),
    charges: log.charges, reserve: log.reserve, rewritten: w.work.rewritten - rewritten, stats: statsSince(run.stats, before),
  })
}

/** Whether a second write would stay within the budget at each of its tests, so that it ends as the recorded one. */
function fits(w: Writer, record: ModeRecord): boolean {
  const charged = chargeOf(w.parseCache, record.charges)
  return charged !== null && w.work.spent + charged + record.reserve <= Math.min(w.work.cap, WORK_FLOOR)
}

// `remember` empties the trees of the cache at this count, and a write that crosses it parses some sources twice.
const CACHED_SOURCES = 128

/** What a second write is charged with the sources that are kept now, or null where it could empty the cache. */
function chargeOf(cache: Writer['parseCache'], charges: WorkLog['charges']): number | null {
  const added = new Set<string>()
  let total = 0
  for (const charge of charges) {
    if (typeof charge === 'number') {
      total += charge
      continue
    }
    const [source, , cacheable] = charge
    if (cacheable && (added.has(source) || cache.trees.has(source))) continue
    total += source.length
    if (cacheable) added.add(source)
  }
  return cache.trees.size + added.size < CACHED_SOURCES ? total : null
}

function replay(w: Writer, stats: WriterStats, known: ModeRecord): void {
  restore(w, known.end)
  w.linkPlaced.clear()
  for (const [node, offsets] of known.linkPlaced) w.linkPlaced.set(node, new Set(offsets))
  w.probes.clear()
  for (const [key, result] of known.probes) w.probes.set(key, result)
  for (const [entry, part] of known.captions) entry.part = part
  const { chars } = w.work
  for (const charge of known.charges) {
    if (typeof charge === 'number') chargeText(w.work, charge)
    else chargeParse(w, ...charge)
  }
  w.work.spent += w.work.chars - chars
  w.work.rewritten += known.rewritten
  stats.planned += known.stats.planned
  stats.repaired += known.stats.repaired
  for (const [reason, count] of known.stats.reasons) stats.reasons.set(reason, (stats.reasons.get(reason) ?? 0) + count)
  stats.work.push(...known.stats.work)
}

interface StatsBefore extends Pick<WriterStats, 'planned' | 'repaired' | 'reasons'> { entries: number }

function statsBefore({ planned, repaired, reasons, work }: WriterStats): StatsBefore {
  return { planned, repaired, reasons: new Map(reasons), entries: work.length }
}

function statsSince(stats: WriterStats, before: StatsBefore): StatsChange {
  return {
    planned: stats.planned - before.planned, repaired: stats.repaired - before.repaired, work: stats.work.slice(before.entries),
    reasons: [...stats.reasons].map(([reason, count]): [string, number] => [reason, count - (before.reasons.get(reason) ?? 0)])
      .filter(([, count]) => count > 0),
  }
}
