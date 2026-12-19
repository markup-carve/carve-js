// Remove redundant writer backslashes with bounded readback rounds.
import { ESCAPE_MARK, OPEN_BRACE, isStraightQuote } from './write-tables.ts'
import { pushAll } from './arrays.ts'
import type { Node, TextNode } from './ast.ts'
import { utf8Length } from './positions.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { createCheck, exhausted, parseChunk } from './write-check.ts'
import { locateTexts } from './write-kinds.ts'
import { type PruneScan, differingRanges, matchesGroup, prunableOpener } from './write-prune-scan.ts'
import type { Writer } from './write-state.ts'
import { sameLines } from './write-plan-group.ts'
import { dropEscapes } from './write-repair-group.ts'
import { refuseRepair, resetLines } from './write-repair-state.ts'

// C2-W-010: the batch rounds of the prune; a group they do not settle is pruned one candidate per parse.
const MAX_PRUNE_ROUNDS = 16

/** A backslash placed by a reported brace kind stays even when removing it would still read back. */
function reportedBraceEscape(w: Pick<Writer, 'reportedBraceKinds'>, source: string, at: number): boolean {
  if (source[at + 1] !== OPEN_BRACE) return false
  return w.reportedBraceKinds.has(OPEN_BRACE) || w.reportedBraceKinds.has(`${OPEN_BRACE}${source[at + 2] ?? ''}`)
}

/** The prunable backslashes of `source`, by their offset. */
function pruneCandidates(w: Writer, source: string, protectedStars: ReadonlySet<number>): number[] {
  const found: number[] = []
  const scan: PruneScan = { scanned: 0, byte: 0, stars: null, others: null, found: new Map() }
  for (let at = source.indexOf(ESCAPE_MARK); at >= 0; at = source.indexOf(ESCAPE_MARK, at + 1)) {
    // C2-W-125, case two: a backslash directly behind a quote mark is the escape of the neighbor that decides its direction.
    if (!protectedStars.has(at) && !reportedBraceEscape(w, source, at) && !isStraightQuote(source[at - 1]) &&
      prunableOpener(w, source, at, scan)) found.push(at)
  }
  return found
}

/** `source` without the backslashes at `drop` (ascending), and the UTF-8 offset in the result where each one stood. */
function withoutBackslashes(source: string, drop: readonly number[]): { text: string, bytes: number[] } {
  const parts: string[] = []
  const bytes: number[] = []
  let from = 0
  let byte = 0
  for (const at of drop) {
    parts.push(source.slice(from, at))
    byte += utf8Length(source.slice(from, at))
    bytes.push(byte)
    from = at + 1
  }
  parts.push(source.slice(from))
  return { text: parts.join(''), bytes }
}

/** The first index of the ascending `values` whose value is at least `least`. */
function firstAtLeast(values: readonly number[], least: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (values[middle]! < least) low = middle + 1
    else high = middle
  }
  return low
}

interface Placed {
  kept: number[]
  waiting: number[]
  decided: Set<number>
}

/**
 * The candidates of `pending` (by offset, with their UTF-8 offsets `bytes` in the trial) inside each differing range:
 * one alone there is kept, and of several the first stays pending while the rest wait. Null where a range holds none.
 */
function placeDifferences(ranges: readonly [number, number][], pending: readonly number[], bytes: readonly number[]):
  Placed | null {
  const placed: Placed = { kept: [], waiting: [], decided: new Set() }
  for (const [start, end] of ranges) {
    const inside: number[] = []
    for (let k = firstAtLeast(bytes, start); k < bytes.length && bytes[k]! < end; k++) inside.push(pending[k]!)
    // A node that differs with no removal inside it differs from a removal elsewhere, which the rounds cannot place.
    if (inside.length === 0) return null
    if (inside.length === 1) placed.kept.push(inside[0]!)
    for (const at of inside.length === 1 ? inside : inside.slice(1)) placed.decided.add(at)
    pushAll(placed.waiting, inside.slice(1))
  }
  return placed
}

/** `source` without the backslashes at `removed`, and the backslashes at `kept` by their offset there. */
function prunedSource(source: string, removed: number[], kept: readonly number[]):
  { source: string, kept: Set<number>, removed: number[] } {
  removed.sort((a, b) => a - b)
  const shifted = new Set<number>()
  let before = 0
  for (const at of [...kept].sort((a, b) => a - b)) {
    while (before < removed.length && removed[before]! < at) before++
    shifted.add(at - before)
  }
  return { source: withoutBackslashes(source, removed).text, kept: shifted, removed }
}

/**
 * C2-W-088, C2-W-010: removes the candidates together, so one parse decides many. A candidate inside a node that
 * then differs, alone there, keeps its backslash; of several there, the first is tried alone in the next round.
 * Returns the source with the removals that read back and the backslashes it kept, or null to prune one by one.
 */
function pruneInRounds(w: Writer, group: readonly Node[], source: string, candidates: readonly number[]):
  { source: string, kept: Set<number>, removed: number[] } | null {
  let pending = [...candidates]
  let waiting: number[] = []
  const removed: number[] = []
  const kept: number[] = []
  for (let round = 0; pending.length > 0; round++) {
    if (round === MAX_PRUNE_ROUNDS || exhausted(w)) return null
    const drop = [...removed, ...pending].sort((x, y) => x - y)
    const trial = withoutBackslashes(source, drop)
    const parsed = parseChunk(w, trial.text)
    if (matchesGroup(parsed.children, group)) {
      pushAll(removed, pending)
      pending = waiting
      waiting = []
      continue
    }
    const ranges: [number, number][] = []
    differingRanges(parsed.children, group, [0, Infinity], ranges)
    const byteOf = new Map(drop.map((at, index) => [at, trial.bytes[index]!]))
    const placed = placeDifferences(ranges, pending, pending.map((at) => byteOf.get(at)!))
    if (placed === null || placed.decided.size === 0) return null
    pushAll(kept, placed.kept)
    pushAll(waiting, placed.waiting)
    pending = pending.filter((at) => !placed.decided.has(at))
    if (pending.length === 0) {
      pending = waiting.sort((x, y) => x - y)
      waiting = []
    }
  }
  return prunedSource(source, removed, kept)
}

/** The source after the rounds of `pruneInRounds`, with the backslashes they kept; as given where they do not apply. */
function pruneBatch(w: Writer, group: readonly Node[], source: string, protectedStars: ReadonlySet<number>):
  { source: string, kept: Set<number>, removed: number[] } {
  const candidates = pruneCandidates(w, source, protectedStars)
  if (candidates.length < 2 || !matchesGroup(parseChunk(w, source).children, group)) return { source, kept: new Set(), removed: [] }
  const batched = pruneInRounds(w, group, source, candidates)
  if (batched === null) return { source, kept: new Set(), removed: [] }
  if (batched.source !== source) w.parsed = parseChunk(w, batched.source)
  return batched
}

/** C2-W-088 and C2-W-089: test candidate escapes within the group that wrote them. */
export function pruneGroupEscapes(w: Writer, group: readonly Node[], first: boolean): void {
  const written = w.lines
  const original = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  let protectedStars = reportedStarPositions(w, group, original)
  const batch = pruneBatch(w, group, original, protectedStars)
  let { source, kept } = batch
  protectedStars = shiftedPositions(protectedStars, batch.removed)
  let at = source.indexOf(ESCAPE_MARK)
  // A pruned backslash at `at` leaves the source before `at` as it was, so the scan goes on from there.
  const scan: PruneScan = { scanned: 0, byte: 0, stars: null, others: null, found: new Map() }
  while (at >= 0) {
    // C2-W-133: each candidate is one parse more, so the pruning counts toward the limit of the repair.
    if (exhausted(w)) {
      const host = group[0]
      if (host !== undefined) refuseRepair(w, host)
      break
    }
    // C2-W-125, case two: a backslash directly behind a quote mark is the escape of the neighbor that decides its direction.
    if (!kept.has(at) && !protectedStars.has(at) && !reportedBraceEscape(w, source, at) &&
      !isStraightQuote(source[at - 1]) &&
      prunableOpener(w, source, at, scan)) {
      const candidate = source.slice(0, at) + source.slice(at + 1)
      const parsed = parseChunk(w, candidate)
      if (matchesGroup(parsed.children, group)) {
        source = candidate
        w.parsed = parsed
        scan.stars = null
        scan.others = null
        scan.found.clear()
        const pruned = at
        kept = new Set([...kept].map((offset) => (offset > pruned ? offset - 1 : offset)))
        protectedStars = shiftedPositions(protectedStars, [pruned])
        at = source.indexOf(ESCAPE_MARK, at)
        continue
      }
    }
    at = source.indexOf(ESCAPE_MARK, at + 1)
  }
  w.lines = source.slice(first ? 0 : 1, -1).split('\n')
  if (!sameLines(w.lines, written)) w.prunedFrom.set(w.lines.join('\n'), { group: [...group], written })
}

/** Locate the backslashes of reported star-kind rounds in the current group spelling. */
function reportedStarPositions(w: Writer, group: readonly Node[], source: string): Set<number> {
  if (w.reportedStarEscapes.size === 0) return new Set()
  const starts = locateTexts(createCheck(w), group, source).starts
  const positions = new Set<number>()
  for (const [node, reported] of w.reportedStarEscapes) {
    const place = starts.get(node)
    if (place === undefined) continue
    const [start, escapes] = place
    const placed = new Set(w.escapes.get(node) ?? [])
    let before = 0
    for (const at of [...reported].sort((a, b) => a - b)) {
      while (before < escapes.length && escapes[before]! < at) before++
      if (placed.has(at)) positions.add(start + at + before)
    }
  }
  return positions
}

/** Shift protected positions when earlier backslashes have been pruned. */
function shiftedPositions(positions: ReadonlySet<number>, removed: readonly number[]): Set<number> {
  if (removed.length === 0) return new Set(positions)
  const shifted = new Set<number>()
  const sorted = [...removed].sort((a, b) => a - b)
  for (const at of positions) {
    shifted.add(at - firstAtLeast(sorted, at))
  }
  return shifted
}

/**
 * C2-W-003 (carve-js#5715): the prune takes backslashes out of the lines, not out of `escapes`. Before a later write of
 * the group with the verbatim references of C2-W-075 the pruned ones leave `escapes` too, so that write does not bring
 * them back. True where `escapes` changed; where the trace cannot place every pruned one, they stay.
 */
export function dropPrunedEscapes(w: Writer, group: readonly Node[], lines: readonly string[]): boolean {
  const from = w.prunedFrom.get(lines.join('\n'))
  if (from === undefined || from.group.length !== group.length || from.group.some((node, at) => node !== group[at])) return false
  const { lead, leadSkip, bareDotLead, verbatimRefs } = w
  const kept = w.lines
  const starts = new Map(w.starts)
  const placed = new Map(w.escapes)
  // The lines were written by the rounds, which read every reference from the tree.
  w.verbatimRefs = false
  try {
    const written = tracedWrite(w, group, from.written.join('\n'))
    const dropped = written === null ? null : prunedMarks(written.marked, written.mark, lines.join('\n'))
    if (written === null || dropped === null || dropped.length === 0) return false
    dropEscapes(w, dropped.map((index) => written.escapes[index]!))
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (sameLines(w.lines, lines)) return true
    w.escapes = placed
    return false
  } finally {
    w.verbatimRefs = verbatimRefs
    w.lines = kept
    w.lead = lead
    w.leadSkip = leadSkip
    w.bareDotLead = bareDotLead
    w.starts.clear()
    for (const [key, value] of starts) w.starts.set(key, value)
  }
}

/** The group written with each backslash of `escapes` as a mark, where that write gives `full` with the marks read back. */
function tracedWrite(w: Writer, group: readonly Node[], full: string):
  { marked: string, mark: string, escapes: [TextNode, number][] } | null {
  const trace = { mark: absentMark(full), written: [] as [TextNode, number][] }
  w.escapeTrace = trace
  try {
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
  } finally {
    w.escapeTrace = null
  }
  const marked = w.lines.join('\n')
  if (marked.replaceAll(trace.mark, '\\') !== full || marked.split(trace.mark).length - 1 !== trace.written.length) return null
  return { marked, mark: trace.mark, escapes: trace.written }
}

/** A character that `text` does not hold, which stands for a traced backslash. */
function absentMark(text: string): string {
  let code = 0xe000
  while (text.includes(String.fromCharCode(code))) code++
  return String.fromCharCode(code)
}

/**
 * The indexes of the marks of `marked` that `pruned` lacks. Pruning only takes backslashes out, and in a run of them
 * which one went changes no byte, so a run gives up its marks first. Null where `pruned` is no such shortening.
 */
function prunedMarks(marked: string, mark: string, pruned: string): number[] | null {
  const dropped: number[] = []
  const cursor = { at: 0, to: 0, marks: 0 }
  while (cursor.at < marked.length) {
    const char = marked[cursor.at]
    if (char === ESCAPE_MARK || char === mark) {
      if (!dropRun(marked, mark, pruned, cursor, dropped)) return null
    } else {
      if (char !== pruned[cursor.to]) return null
      cursor.at++
      cursor.to++
    }
  }
  return cursor.to === pruned.length ? dropped : null
}

/** The run of backslashes and marks at `cursor.at`, against the run of backslashes `pruned` keeps of it. */
function dropRun(marked: string, mark: string, pruned: string, cursor: { at: number, to: number, marks: number },
  dropped: number[]): boolean {
  const first = cursor.marks
  let end = cursor.at
  for (; end < marked.length && (marked[end] === ESCAPE_MARK || marked[end] === mark); end++) if (marked[end] === mark) cursor.marks++
  let kept = 0
  while (pruned[cursor.to + kept] === ESCAPE_MARK) kept++
  const gone = end - cursor.at - kept
  if (gone < 0 || gone > cursor.marks - first) return false
  for (let index = first; index < first + gone; index++) dropped.push(index)
  cursor.at = end
  cursor.to += kept
  return true
}
