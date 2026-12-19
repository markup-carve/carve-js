import { CarveError } from './error.ts'
import { required } from './required.ts'
import { type DocumentNode } from './ast.ts'
import { decodeTree, encodeTree } from './ast-json.ts'
import { CarveTreeError, validateTree } from './ast-validate.ts'
import { AST_RESULTS, NODE_SLOTS, type ResultField } from './ast-tables.ts'
import { type ExtensionDefinition } from './extensions/types.ts'

type Value = null | boolean | number | string | Value[] | Fields
interface Fields { [key: string]: Value }
export type MergeConflictReason = 'both-changed' | 'delete-edit' | 'concurrent-sequence-edit' | 'identity-collision' | 'result-invalid'

export interface MergeConflict {
  path: string
  reason: MergeConflictReason
  baseNodeId?: string
  oursPath?: string
  theirsPath?: string
}

export type MergeResult =
  | { status: 'merged', tree: DocumentNode, conflicts: [] }
  | { status: 'conflicted', tree: null, conflicts: MergeConflict[] }

/** C2-T-063: why a merge state is internally inconsistent; the message carries the detail. */
export type MergeErrorReason = 'inconsistent-state'

export class CarveMergeError extends CarveError {
  override readonly name = 'CarveMergeError'
  readonly reason: MergeErrorReason
  constructor(reason: MergeErrorReason, detail: string) {
    super(detail)
    this.reason = reason
  }
}

function record(value: Value): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function equal(a: Value | undefined, b: Value | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined || a === null || b === null || typeof a !== typeof b) return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, at) => equal(item, b[at]))
  if (!record(a) || !record(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => equal(a[key], b[key]))
}

/** C2-A-224: the host id of a node; a resource or other record with an `id` is no node. */
function id(value: Value): string | undefined {
  if (!record(value) || typeof value['type'] !== 'string') return undefined
  const key = value['id']
  return typeof key === 'string' ? key : undefined
}

function pointer(path: string, key: string | number): string {
  return `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`
}

/** Drop geometry and derived resolution fields before combining semantic changes. */
function slotPath(paths: readonly string[], key: string): { node: boolean, nested: string[] } {
  const nested = paths.flatMap((path) => path.startsWith(`${key}.`) ? [path.slice(key.length + 1)]
    : path.startsWith('*.') ? [path.slice(2)] : [])
  return { node: paths.includes(key) || paths.includes('*'), nested }
}

function joinableText(last: Value | undefined, next: Value): last is Fields {
  if (last === undefined || !record(last) || !record(next) || last['type'] !== 'text' || next['type'] !== 'text') return false
  const keys = Object.keys(last).filter((key) => key !== 'value')
  return keys.length === Object.keys(next).filter((key) => key !== 'value').length &&
    keys.every((key) => equal(last[key], next[key]))
}

function coalescedTexts(items: readonly Value[]): Value[] {
  const result: Value[] = []
  for (const item of items) {
    const last = result[result.length - 1]
    if (joinableText(last, item) && record(item)) {
      result[result.length - 1] = { ...last, value: `${String(last['value'] ?? '')}${String(item['value'] ?? '')}` }
    } else result.push(item)
  }
  return result
}

/** Keep text anchors when a revision removes every soft break in one inline run. */
function bridgedTextRun(base: Value[], revision: Value[]): Value[] {
  if (revision.length !== 1 || base.length < 3 || base.length % 2 === 0) return revision
  const joined = revision[0]
  if (joined === undefined || !record(joined) || joined['type'] !== 'text') return revision
  const pieces: Value[] = []
  for (let at = 0; at < base.length; at++) {
    const item = required(base[at])
    if (at % 2 === 1) {
      if (!record(item) || item['type'] !== 'soft_break' && item['type'] !== 'hard_break') return revision
    } else {
      if (!joinableText(joined, item)) return revision
      pieces.push(item)
    }
  }
  const value = pieces.map((piece) => record(piece) ? String(piece['value'] ?? '') : '').join('')
  return joined['value'] === value ? pieces : revision
}

function omittedNodeField(key: string, value: Fields, results: readonly ResultField[] | undefined): boolean {
  if (key === 'pos' || key === 'segments' || key === 'srcByteLength') return true
  const result = results?.find((item) => item.field === key)
  return result !== undefined && (result.when === undefined || result.when === 'reference use' && value['key'] !== undefined)
}

/** Git compares the same authored fields as merge, with paragraph wrapping folded into text. */
export function gitDocument(tree: DocumentNode): DocumentNode {
  return decodeTree(JSON.stringify(semantic(JSON.parse(encodeTree(tree)) as Value, true, [], new GitWraps())))
}

function foldProse(items: Value[]): void {
  for (let at = 1; at + 1 < items.length; at++) {
    const item = required(items[at])
    const next = required(items[at + 1])
    if (record(item) && item['type'] === 'soft_break' && joinableText(items[at - 1], next)) {
      items[at] = { type: 'text', value: ' ' }
    }
  }
}

// Only unique plain runs can supply base line boundaries without guessing.
class LineRuns {
  private readonly runs = new Map<string, Value[] | null>()

  constructor(base: Value[]) {
    this.walk(base, (text, run) => {
      this.runs.set(text, this.runs.has(text) ? null : run)
      return run
    })
  }

  align(side: Value[]): Value[] {
    return this.walk(side, (text, run) => this.runs.get(text) ?? run)
  }

  private walk(items: Value[], visit: (text: string, run: Value[]) => Value[]): Value[] {
    const result: Value[] = []
    for (let at = 0; at < items.length;) {
      const start = at
      const first = required(items[at++])
      if (!record(first) || first['type'] !== 'text' || Object.keys(first).length !== 2) {
        result.push(first)
        continue
      }
      const words = [String(first['value'])]
      while (at + 1 < items.length && equal(items[at], { type: 'soft_break' })) {
        const next = required(items[at + 1])
        if (!record(next) || !joinableText(first, next)) break
        words.push(String(next['value']))
        at += 2
      }
      for (const item of visit(words.join(' '), items.slice(start, at))) result.push(item)
    }
    return result
  }
}

/** Keep the original siblings attached to their folded sequence, even across block moves. */
class GitWraps {
  // An outer retry can encounter the same nested merge at a different index.
  readonly decisions = new WeakMap<Value[], { ours: Value[], theirs: Value[], result: Value[] | null }>()
  private readonly originals = new WeakMap<Value[], Value[]>()

  fold(items: Value[]): Value[] {
    if (!items.some(item => record(item) && item['type'] === 'soft_break')) return coalescedTexts(items)
    const folded = items.slice()
    foldProse(folded)
    const result = coalescedTexts(folded)
    this.originals.set(result, items)
    return result
  }

  hasBoundary(items: Value[]): boolean {
    return this.originals.has(items) || items.some(item => record(item) && item['type'] === 'hard_break')
  }

  original(items: Value[]): Value[] {
    return this.originals.get(items) ?? items
  }
}

function semantic(value: Value, node: boolean, paths: readonly string[] = [], wraps?: GitWraps): Value {
  if (Array.isArray(value)) {
    const items = value.map((item) => semantic(item, node, paths, wraps))
    if (node && wraps) return wraps.fold(items)
    return node ? coalescedTexts(items) : items
  }
  if (!record(value)) return value
  const type = node ? value['type'] : undefined
  const results = typeof type === 'string' ? AST_RESULTS.get(type) : undefined
  const slots = typeof type === 'string' ? NODE_SLOTS.get(type) ?? [] : paths
  const copy = Object.create(null) as Fields
  for (const [key, child] of Object.entries(value)) {
    if (node && omittedNodeField(key, value, results)) continue
    const slot = slotPath(slots, key)
    copy[key] = semantic(child, slot.node, slot.nested, wraps)
  }
  return copy
}

/** Use neighboring unique anchors to identify one surviving repeated sibling. */
function matchAnchoredDuplicates(base: readonly Value[], revision: readonly Value[],
  matches: Map<number, number>, used: Set<number>, signatures: Map<string, number[]>): void {
  const left: number[] = []
  const right: number[] = []
  let anchor = -1
  for (let at = 0; at < base.length; at++) {
    left[at] = anchor
    anchor = matches.get(at) ?? anchor
  }
  anchor = revision.length
  for (let at = base.length - 1; at >= 0; at--) {
    right[at] = anchor
    anchor = matches.get(at) ?? anchor
  }
  const candidates = new Map<number, number[]>()
  base.forEach((value, at) => {
    if (matches.has(at)) return
    const indexes = signatures.get(JSON.stringify(value))
    if (indexes?.length !== 1 || used.has(required(indexes[0]))) return
    const revisionAt = required(indexes[0])
    if (required(left[at]) >= revisionAt || required(right[at]) <= revisionAt) return
    const group = candidates.get(revisionAt) ?? []
    group.push(at)
    candidates.set(revisionAt, group)
  })
  for (const [revisionAt, group] of candidates) if (group.length === 1) {
    matches.set(required(group[0]), revisionAt)
    used.add(revisionAt)
  }
}

function uniqueMatches(base: readonly Value[], revision: readonly Value[]): Map<number, number> {
  const matches = new Map<number, number>()
  const used = new Set<number>()
  const byId = new Map<string, number>()
  revision.forEach((value, at) => { const key = id(value); if (key !== undefined) byId.set(key, at) })
  base.forEach((value, at) => {
    const key = id(value)
    const found = key === undefined ? undefined : byId.get(key)
    if (found !== undefined) { matches.set(at, found); used.add(found) }
  })
  const signatures = new Map<string, number[]>()
  revision.forEach((value, at) => {
    if (used.has(at)) return
    const key = JSON.stringify(value)
    const indexes = signatures.get(key) ?? []
    indexes.push(at)
    signatures.set(key, indexes)
  })
  const baseCounts = signatureCounts(base)
  base.forEach((value, at) => {
    if (matches.has(at)) return
    const key = JSON.stringify(value)
    const indexes = signatures.get(key)
    if (baseCounts.get(key) === 1 && indexes?.length === 1 && !used.has(required(indexes[0]))) {
      matches.set(at, required(indexes[0]))
      used.add(required(indexes[0]))
    }
  })
  matchAnchoredDuplicates(base, revision, matches, used, signatures)
  // Remaining equal-sized runs between anchors have one monotone pairing.
  const anchors = [[-1, -1], ...[...matches].sort((a, b) => a[0] - b[0]), [base.length, revision.length]]
  for (let at = 1; at < anchors.length; at++) {
    const [startBase, startRevision] = required(anchors[at - 1])
    const [endBase, endRevision] = required(anchors[at])
    const left = required(endBase) - required(startBase) - 1
    if (left !== required(endRevision) - required(startRevision) - 1) continue
    for (let offset = 1; offset <= left; offset++) {
      const baseAt = required(startBase) + offset
      const revisionAt = required(startRevision) + offset
      if (!matches.has(baseAt) && !used.has(revisionAt)) { matches.set(baseAt, revisionAt); used.add(revisionAt) }
    }
  }
  return matches
}

function signatureCounts(items: readonly Value[]): Map<string, number> {
  const found = new Map<string, number>()
  for (const item of items) {
    const signature = JSON.stringify(item)
    found.set(signature, (found.get(signature) ?? 0) + 1)
  }
  return found
}

/** Decide whether repeated sibling signatures lack a shared exact anchor. */
class DuplicateMatcher {
  private readonly base: readonly Value[]
  private readonly stable: Map<string, boolean>
  private readonly baseCounts: Map<string, number>
  private readonly oursCounts: Map<string, number>
  private readonly theirsCounts: Map<string, number>
  private readonly anchorPrefix: number[]

  constructor(base: readonly Value[], ours: readonly Value[], theirs: readonly Value[]) {
    this.base = base
    this.stable = new Map()
    base.forEach((value, at) => {
      const key = JSON.stringify(value)
      this.stable.set(key, (this.stable.get(key) ?? true) && equal(value, ours[at]) && equal(value, theirs[at]))
    })
    this.baseCounts = signatureCounts(base)
    this.oursCounts = signatureCounts(ours)
    this.theirsCounts = signatureCounts(theirs)
    this.anchorPrefix = [0]
    base.forEach((value) => {
      const key = JSON.stringify(value)
      const unique = this.baseCounts.get(key) === 1 && this.oursCounts.get(key) === 1 &&
        this.theirsCounts.get(key) === 1
      this.anchorPrefix.push(required(this.anchorPrefix[this.anchorPrefix.length - 1]) + (unique ? 1 : 0))
    })
  }

  private anchoredBetween(first: number, last: number): boolean {
    return required(this.anchorPrefix[last]) > required(this.anchorPrefix[first + 1])
  }

  ambiguous(): boolean {
    const seen = new Map<string, number>()
    for (let at = 0; at < this.base.length; at++) {
      const item = required(this.base[at])
      if (id(item) !== undefined) continue
      const key = JSON.stringify(item)
      const count = this.baseCounts.get(key) ?? 0
      if ((this.oursCounts.get(key) ?? 0) > count || (this.theirsCounts.get(key) ?? 0) > count) return true
      const prior = seen.get(key)
      if (prior !== undefined && !this.anchoredBetween(prior, at) && this.stable.get(key) !== true) return true
      seen.set(key, at)
    }
    return false
  }
}

function orderOf(matches: Map<number, number>): number[] {
  return [...matches].sort((a, b) => a[1] - b[1]).map(([base]) => base)
}

function monotone(order: readonly number[]): boolean {
  return order.every((index, at) => at === 0 || required(order[at - 1]) < index)
}

function orderConflict(base: readonly Value[], ours: Map<number, number>, theirs: Map<number, number>): boolean {
  const common = [...ours.keys()].filter((index) => theirs.has(index)).sort((a, b) => a - b)
  const commonSet = new Set(common)
  const oursOrder = orderOf(ours).filter((index) => commonSet.has(index))
  const theirsOrder = orderOf(theirs).filter((index) => commonSet.has(index))
  const natural = common.filter((index) => index < base.length)
  const changedOurs = !equal(oursOrder, natural)
  const changedTheirs = !equal(theirsOrder, natural)
  return changedOurs && changedTheirs && !equal(oursOrder, theirsOrder)
}

/** A deleted node is edited when the survivor moved across a sibling both revisions retain. */
function movedAgainstDeletion(survivor: Map<number, number>, deleted: Map<number, number>): Set<number> {
  const order = orderOf(survivor)
  const before: number[] = []
  let largest = -1
  for (const index of order) {
    before.push(largest)
    if (deleted.has(index)) largest = Math.max(largest, index)
  }
  let smallest = Infinity
  const moved = new Set<number>()
  for (let at = order.length - 1; at >= 0; at--) {
    const index = required(order[at])
    if (!deleted.has(index) && (required(before[at]) > index || smallest < index)) moved.add(index)
    if (deleted.has(index)) smallest = Math.min(smallest, index)
  }
  return moved
}

function additions(revision: readonly Value[], matches: Map<number, number>, baseLength: number): Map<number, Value[]> {
  const reverse = new Map([...matches].map(([base, at]) => [at, base]))
  const gaps = new Map<number, Value[]>()
  let gap = 0
  revision.forEach((value, at) => {
    const matched = reverse.get(at)
    if (matched !== undefined) { gap = Math.min(matched + 1, baseLength); return }
    const list = gaps.get(gap) ?? []
    list.push(value)
    gaps.set(gap, list)
  })
  return gaps
}

const LIST_EDGE = -1

/**
 * Base gaps of `revision`'s insertions whose anchors `other` separates by a move (C2-T-064). Anchors are the
 * nearest base siblings both revisions keep, or the list edge; `other`'s order must keep them adjacent.
 */
function displacedInsertionGaps(revision: readonly Value[], matches: Map<number, number>,
  other: Map<number, number>, baseLength: number): number[] {
  const otherOrder = orderOf(other)
  if (monotone(otherOrder)) return []
  const common = otherOrder.filter((index) => matches.has(index))
  const follower = new Map(common.map((index, at) => [index, common[at + 1] ?? LIST_EDGE]))
  follower.set(LIST_EDGE, common[0] ?? LIST_EDGE)
  const reverse = new Map([...matches].map(([base, at]) => [at, base]))
  const displaced = new Set<number>()
  let anchor = LIST_EDGE
  let gap = 0
  let pending: number[] = []
  const settle = (next: number): void => {
    if (follower.get(anchor) !== next) for (const at of pending) displaced.add(at)
    pending = []
    anchor = next
  }
  revision.forEach((_, at) => {
    const matched = reverse.get(at)
    if (matched === undefined) { pending.push(gap); return }
    gap = Math.min(matched + 1, baseLength)
    if (other.has(matched)) settle(matched)
  })
  settle(LIST_EDGE)
  return [...displaced]
}

function insertedIdentities(gaps: Map<number, Value[]>): Map<string, { gap: number, value: Value }> {
  const ids = new Map<string, { gap: number, value: Value }>()
  for (const [gap, values] of gaps) for (const value of values) {
    const key = id(value)
    if (key !== undefined) ids.set(key, { gap, value })
  }
  return ids
}

/** Own conflict collection and the recursive merge walk. */
class MergePlanner {
  readonly conflicts: MergeConflict[] = []
  private readonly wraps: GitWraps | undefined

  constructor(wraps?: GitWraps) { this.wraps = wraps }

  private mergeSequence(base: Value[], ours: Value[], theirs: Value[], path: string): Value[] {
    if (!this.wraps) return this.mergeArray(base, ours, theirs, path)
    const prior = this.wraps.decisions.get(base)
    if (prior?.ours === ours && prior.theirs === theirs) {
      // Only a retry can revisit these siblings. Any conflict disqualifies that retry.
      if (!prior.result) this.conflict(path, 'concurrent-sequence-edit', undefined)
      return prior.result ?? base
    }
    const start = this.conflicts.length
    const result = this.mergeWrapped(base, ours, theirs, path, this.wraps)
    this.wraps.decisions.set(base, { ours, theirs, result: this.conflicts.length === start ? result : null })
    return result
  }

  private mergeWrapped(base: Value[], ours: Value[], theirs: Value[], path: string, wraps: GitWraps): Value[] {
    const start = this.conflicts.length
    const folded = this.mergeArray(base, ours, theirs, path)
    if (this.conflicts.length === start) return folded
    const original = wraps.original(base)
    if (original === base || (!wraps.hasBoundary(ours) && !wraps.hasBoundary(theirs))) return folded
    // Only a clean merge against actual base boundaries can supersede a conflict.
    const retry = new MergePlanner(wraps)
    const runs = new LineRuns(original)
    const result = retry.mergeArray(original, runs.align(wraps.original(ours)), runs.align(wraps.original(theirs)), path)
    if (retry.conflicts.length) return folded
    this.conflicts.length = start
    return result
  }

  private conflict(path: string, reason: MergeConflictReason, base: Value | undefined,
    oursPath?: string, theirsPath?: string): void {
    const entry: MergeConflict = { path, reason }
    const baseNodeId = base === undefined ? undefined : id(base)
    if (baseNodeId !== undefined) entry.baseNodeId = baseNodeId
    if (oursPath !== undefined) entry.oursPath = oursPath
    if (theirsPath !== undefined) entry.theirsPath = theirsPath
    this.conflicts.push(entry)
  }

  private insertionCollision(path: string, ours: Map<number, Value[]>, theirs: Map<number, Value[]>): boolean {
    const ids = insertedIdentities(ours)
    let collided = false
    for (const [gap, values] of theirs) for (const value of values) {
      const key = id(value)
      const prior = key === undefined ? undefined : ids.get(key)
      if (prior === undefined || prior.gap === gap && equal(prior.value, value)) continue
      this.conflict(pointer(path, gap), 'identity-collision', undefined)
      collided = true
    }
    return collided
  }

  private appendGap(output: Value[], path: string, gap: number, ours: readonly Value[], theirs: readonly Value[]): void {
    const seen = new Map<string, Value>()
    const exact = new Map<string, number>()
    for (const item of ours) {
      output.push(item)
      const signature = JSON.stringify(item)
      exact.set(signature, (exact.get(signature) ?? 0) + 1)
      const key = id(item)
      if (key !== undefined) seen.set(key, item)
    }
    for (const item of theirs) {
      const signature = JSON.stringify(item)
      const remaining = exact.get(signature) ?? 0
      if (remaining > 0) { exact.set(signature, remaining - 1); continue }
      const key = id(item)
      if (key !== undefined && seen.has(key)) {
        this.conflict(pointer(path, gap), 'identity-collision', undefined)
        continue
      }
      output.push(item)
    }
  }

  private deletedMoves(base: Value[], ours: Map<number, number>, theirs: Map<number, number>, path: string): boolean {
    const oursMoved = movedAgainstDeletion(ours, theirs)
    const theirsMoved = movedAgainstDeletion(theirs, ours)
    let conflicted = false
    for (let index = 0; index < base.length; index++) {
      const oursOnly = oursMoved.has(index)
      const theirsOnly = theirsMoved.has(index)
      if (!oursOnly && !theirsOnly) continue
      this.conflict(pointer(path, index), 'delete-edit', base[index])
      conflicted = true
    }
    return conflicted
  }

  private displacedGaps(baseLength: number, ours: Value[], theirs: Value[],
    oursMatches: Map<number, number>, theirsMatches: Map<number, number>, path: string): boolean {
    const displaced = new Set([...displacedInsertionGaps(ours, oursMatches, theirsMatches, baseLength),
      ...displacedInsertionGaps(theirs, theirsMatches, oursMatches, baseLength)])
    for (const gap of [...displaced].sort((a, b) => a - b)) {
      this.conflict(pointer(path, gap), 'concurrent-sequence-edit', undefined)
    }
    return displaced.size > 0
  }

  private replacementStart(at: number, previous: number | undefined, matches: Map<number, number>,
    gaps: Map<number, Value[]>): number | undefined {
    if (matches.has(at)) return undefined
    return gaps.has(at) ? at : previous
  }

  // A line or text fragment from the base may have been deleted on the
  // shorter side. Leave it for the original-line retry to resolve.
  private possibleDeletion(item: Value, text: string, wrapped: boolean): boolean {
    if (!record(item)) return false
    if (item['type'] === 'soft_break') return wrapped
    if (item['type'] !== 'text') return false
    const fragment = String(item['value']).trim()
    return fragment.length > 0 && text.includes(fragment)
  }

  private lineBoundary(item: Value): boolean {
    return record(item) && (item['type'] === 'text' || item['type'] === 'soft_break')
  }

  // Folding can hide a deleted line. Only trust a shared replacement at
  // that level if its visible text accounts for the complete base run.
  private visibleText(items: Value[]): string {
    let text = ''
    for (const item of items) {
      if (!record(item)) continue
      if (item['type'] === 'text') text += String(item['value'])
      else if (item['type'] === 'soft_break') text += ' '
      else if (Array.isArray(item['children'])) text += this.visibleText(item['children'])
    }
    return text
  }

  private coversRun(text: string, visible: string, wrapped: boolean): boolean {
    if (visible === text) return true
    if (wrapped) return false
    // A subsequence of the original words can conceal an interior deletion.
    const words = text.split(/\s+/u)
    let at = 0
    for (const word of visible.split(/\s+/u)) {
      if (!word) continue
      at = words.indexOf(word, at)
      if (at < 0) return true
      at++
    }
    return false
  }

  // An insertion next to a retained sibling may already belong to the
  // replacement on the opposite side. Do not emit it a second time.
  private ambiguousInsertion(at: number, start: number | undefined, matches: Map<number, number>,
    gaps: Map<number, Value[]>): boolean {
    return start === at && matches.has(at) && gaps.has(at + 1)
  }

  // Keep the longer gap in its authored order when the other replacement is
  // a complete subsequence. Ordinary insertions still use ours-first ordering.
  private sharedReplacement(at: number, base: Value[], single: boolean, ours: Map<number, Value[]>, theirs: Map<number, Value[]>): boolean {
    const a = required(ours.get(at))
    const b = required(theirs.get(at))
    const [short, long] = a.length <= b.length ? [a, b] : [b, a]
    if (short.length === long.length) return equal(short, long)
    const source = required(base[at])
    if (!single || !record(source) || source['type'] !== 'text') return false
    const text = String(source['value'])
    const wrapped = this.wraps?.original(base) !== base
    if (!this.coversRun(text, this.visibleText(short), wrapped)) return false
    let matched = 0
    for (const item of long) {
      if (equal(short[matched], item)) matched++
      else if (this.possibleDeletion(item, text, wrapped)) return false
    }
    if (matched !== short.length) return false
    if (a.length < b.length) ours.delete(at)
    else theirs.delete(at)
    return true
  }

  private replacementConflict(at: number, left: number | undefined, right: number | undefined,
    base: Value[], single: boolean, ours: Map<number, Value[]>, theirs: Map<number, Value[]>): MergeConflictReason | undefined {
    if (left === undefined || right === undefined) {
      // A replacement starting at an earlier, surviving anchor may be
      // followed by a common deletion. Only oppose edits at this boundary.
      return (left ?? right) === at && this.lineBoundary(required(base[at])) ? 'delete-edit' : undefined
    }
    if (left !== right) return 'both-changed'
    if (at === left && !this.sharedReplacement(left, base, single, ours, theirs)) return 'both-changed'
    return undefined
  }

  private conflictingGaps(path: string, base: Value[], oursMatches: Map<number, number>,
    theirsMatches: Map<number, number>, oursGaps: Map<number, Value[]>, theirsGaps: Map<number, Value[]>): boolean {
    if (this.insertionCollision(path, oursGaps, theirsGaps)) return true
    if (!this.wraps || (!oursGaps.size && !theirsGaps.size)) return false
    // Each insertion can replace a run of deleted siblings up to the next match.
    // Compare the runs even when they start at different gaps.
    let left: number | undefined
    let right: number | undefined
    for (let at = 0; at < base.length; at++) {
      left = this.replacementStart(at, left, oursMatches, oursGaps)
      right = this.replacementStart(at, right, theirsMatches, theirsGaps)
      if (this.ambiguousInsertion(at, left, theirsMatches, theirsGaps) ||
        this.ambiguousInsertion(at, right, oursMatches, oursGaps)) {
        this.conflict(pointer(path, at), 'concurrent-sequence-edit', base[at])
        return true
      }
      if (oursMatches.has(at) || theirsMatches.has(at)) continue
      const single = at + 1 === base.length || (oursMatches.has(at + 1) && theirsMatches.has(at + 1))
      const reason = this.replacementConflict(at, left, right, base, single, oursGaps, theirsGaps)
      if (!reason) continue
      this.conflict(pointer(path, at), reason, base[at])
      return true
    }
    return false
  }

  private mergeArray(base: Value[], ours: Value[], theirs: Value[], path: string): Value[] {
    ours = bridgedTextRun(base, ours)
    theirs = bridgedTextRun(base, theirs)
    if (new DuplicateMatcher(base, ours, theirs).ambiguous()) {
      this.conflict(path, 'concurrent-sequence-edit', undefined)
      return base
    }
    const oursMatches = uniqueMatches(base, ours)
    const theirsMatches = uniqueMatches(base, theirs)
    if (orderConflict(base, oursMatches, theirsMatches)) {
      this.conflict(path, 'concurrent-sequence-edit', undefined)
      return base
    }
    if (this.displacedGaps(base.length, ours, theirs, oursMatches, theirsMatches, path)) return base
    if (this.deletedMoves(base, oursMatches, theirsMatches, path)) return base
    const oursOrder = orderOf(oursMatches)
    const theirsOrder = orderOf(theirsMatches)
    const natural = base.map((_, at) => at)
    const chosen = monotone(oursOrder) ? theirsOrder : oursOrder
    const chosenSet = new Set(chosen)
    const order = [...chosen, ...natural.filter((at) => !chosenSet.has(at))]
    const oursGaps = additions(ours, oursMatches, base.length)
    const theirsGaps = additions(theirs, theirsMatches, base.length)
    if (this.conflictingGaps(path, base, oursMatches, theirsMatches, oursGaps, theirsGaps)) return base
    const result: Value[] = []
    this.appendGap(result, path, 0, oursGaps.get(0) ?? [], theirsGaps.get(0) ?? [])
    for (const index of order) {
      const oursAt = oursMatches.get(index)
      const theirsAt = theirsMatches.get(index)
      const merged = this.mergeValue(base[index], oursAt === undefined ? undefined : ours[oursAt],
        theirsAt === undefined ? undefined : theirs[theirsAt], pointer(path, index))
      if (merged !== undefined) result.push(merged)
      const gap = index + 1
      this.appendGap(result, path, gap, oursGaps.get(gap) ?? [], theirsGaps.get(gap) ?? [])
    }
    return coalescedTexts(result)
  }

  private mergeFields(base: Fields, ours: Fields, theirs: Fields, path: string): Fields {
    const output = Object.create(null) as Fields
    for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
      const merged = this.mergeValue(base[key], ours[key], theirs[key], pointer(path, key))
      if (merged !== undefined) output[key] = merged
    }
    return output
  }

  private mergeAdded(ours: Value | undefined, theirs: Value | undefined, path: string): Value | undefined {
    if (ours !== undefined && theirs !== undefined && record(ours) && record(theirs)) {
      return this.mergeFields({}, ours, theirs, path)
    }
    this.conflict(path, 'both-changed', undefined)
    return undefined
  }

  private mergeChanged(base: Value | undefined, ours: Value | undefined,
    theirs: Value | undefined, path: string): Value | undefined {
    if (base === undefined) return this.mergeAdded(ours, theirs, path)
    if (ours === undefined || theirs === undefined) {
      this.conflict(path, 'delete-edit', base)
      return base
    }
    if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) return this.mergeSequence(base, ours, theirs, path)
    if (record(base) && record(ours) && record(theirs) && base['type'] === ours['type'] && base['type'] === theirs['type']) {
      return this.mergeFields(base, ours, theirs, path)
    }
    this.conflict(path, 'both-changed', base)
    return base
  }

  mergeValue(base: Value | undefined, ours: Value | undefined,
    theirs: Value | undefined, path: string): Value | undefined {
    if (equal(ours, theirs)) return ours
    if (equal(ours, base)) return theirs
    if (equal(theirs, base)) return ours
    return this.mergeChanged(base, ours, theirs, path)
  }
}

/** Merge two semantic revisions of a common 2.0 tree without changing the inputs. */
export function mergeTree(base: DocumentNode, ours: DocumentNode, theirs: DocumentNode,
  options: { extensions?: readonly ExtensionDefinition[] } = {}): MergeResult {
  return mergeDocuments(base, ours, theirs, options.extensions ?? [])
}

export function mergeGitDocuments(base: DocumentNode, ours: DocumentNode, theirs: DocumentNode): MergeResult {
  return mergeDocuments(base, ours, theirs, [], new GitWraps())
}

function mergeDocuments(base: DocumentNode, ours: DocumentNode, theirs: DocumentNode,
  extensions: readonly ExtensionDefinition[], wraps?: GitWraps): MergeResult {
  validateTree(base, undefined, undefined, extensions)
  validateTree(ours, undefined, undefined, extensions)
  validateTree(theirs, undefined, undefined, extensions)
  const planner = new MergePlanner(wraps)
  const prepare = (tree: DocumentNode) => semantic(JSON.parse(encodeTree(tree)) as Value, true, [], wraps)
  const merged = planner.mergeValue(prepare(base), prepare(ours), prepare(theirs), '')
  if (planner.conflicts.length > 0) return { status: 'conflicted', tree: null, conflicts: planner.conflicts }
  if (merged === undefined) throw new CarveMergeError('inconsistent-state', 'the merged root was removed')
  try { return { status: 'merged', tree: decodeTree(JSON.stringify(merged), undefined, extensions), conflicts: [] } }
  catch (error) {
    if (error instanceof CarveTreeError) return { status: 'conflicted', tree: null,
      conflicts: [{ path: error.path, reason: 'result-invalid' }] }
    throw error
  }
}
