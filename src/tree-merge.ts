import { type DocumentNode } from './ast.ts'
import { decodeTree, encodeTree } from './ast-json.ts'
import { CarveTreeError, validateTree } from './ast-validate.ts'
import { AST_RESULTS } from './ast-tables.ts'
import { type ExtensionDefinition } from './extensions/types.ts'

type Value = null | boolean | number | string | Value[] | Fields
interface Fields { [key: string]: Value }
type Reason = 'both-changed' | 'delete-edit' | 'concurrent-sequence-edit' | 'identity-collision' | 'result-invalid'

export interface MergeConflict {
  path: string
  reason: Reason
  baseNodeId?: string
  oursPath?: string
  theirsPath?: string
}

export type MergeResult =
  | { status: 'merged', tree: DocumentNode, conflicts: [] }
  | { status: 'conflicted', tree: null, conflicts: MergeConflict[] }

export class CarveMergeError extends Error {
  constructor(message: string) { super(message); this.name = 'CarveMergeError' }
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

function id(value: Value): string | undefined {
  if (!record(value)) return undefined
  const data = value['data']
  if (data === undefined || !record(data)) return undefined
  const identity = data['carve.identity']
  return identity !== undefined && record(identity) && typeof identity['id'] === 'string' ? identity['id'] : undefined
}

function pointer(path: string, key: string | number): string {
  return `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`
}

/** Drop geometry and derived resolution fields before combining semantic changes. */
function semantic(value: Value): Value {
  if (Array.isArray(value)) return value.map(semantic)
  if (!record(value)) return value
  const type = value['type']
  const results = typeof type === 'string' ? AST_RESULTS.get(type) : undefined
  const copy: Fields = {}
  for (const [key, child] of Object.entries(value)) {
    if (typeof type === 'string' && (key === 'pos' || key === 'segments' || key === 'srcByteLength')) continue
    const result = results?.find((item) => item.field === key)
    if (result !== undefined && (result.when === undefined || result.when === 'reference use' && value['key'] !== undefined)) continue
    copy[key] = semantic(child)
  }
  return copy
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
  base.forEach((value, at) => {
    if (matches.has(at)) return
    const indexes = signatures.get(JSON.stringify(value))
    if (indexes?.length === 1) { matches.set(at, indexes[0]!); used.add(indexes[0]!) }
  })
  // Remaining equal-sized runs between anchors have one monotone pairing.
  const anchors = [[-1, -1], ...[...matches].sort((a, b) => a[0] - b[0]), [base.length, revision.length]]
  for (let at = 1; at < anchors.length; at++) {
    const [startBase, startRevision] = anchors[at - 1]!
    const [endBase, endRevision] = anchors[at]!
    const left = endBase! - startBase! - 1
    if (left !== endRevision! - startRevision! - 1) continue
    for (let offset = 1; offset <= left; offset++) {
      const baseAt = startBase! + offset
      const revisionAt = startRevision! + offset
      if (!matches.has(baseAt) && !used.has(revisionAt)) { matches.set(baseAt, revisionAt); used.add(revisionAt) }
    }
  }
  return matches
}

function duplicateAmbiguity(base: readonly Value[], ours: readonly Value[], theirs: readonly Value[]): boolean {
  const seen = new Set<string>()
  for (const item of base) {
    if (id(item) !== undefined) continue
    const key = JSON.stringify(item)
    if (seen.has(key) && !equal(base as Value, ours as Value) && !equal(base as Value, theirs as Value)) return true
    seen.add(key)
  }
  return false
}

function orderOf(matches: Map<number, number>): number[] {
  return [...matches].sort((a, b) => a[1] - b[1]).map(([base]) => base)
}

function orderConflict(base: readonly Value[], ours: Map<number, number>, theirs: Map<number, number>): boolean {
  const common = [...ours.keys()].filter((index) => theirs.has(index)).sort((a, b) => a - b)
  const commonSet = new Set(common)
  const oursOrder = orderOf(ours).filter((index) => commonSet.has(index))
  const theirsOrder = orderOf(theirs).filter((index) => commonSet.has(index))
  const natural = common.filter((index) => index < base.length)
  const changedOurs = !equal(oursOrder as Value, natural as Value)
  const changedTheirs = !equal(theirsOrder as Value, natural as Value)
  return changedOurs && changedTheirs && !equal(oursOrder as Value, theirsOrder as Value)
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

/** Own conflict collection and the recursive merge walk. */
class MergePlanner {
  readonly conflicts: MergeConflict[] = []

  private conflict(path: string, reason: Reason, base: Value | undefined,
    oursPath?: string, theirsPath?: string): void {
    const entry: MergeConflict = { path, reason }
    const baseNodeId = base === undefined ? undefined : id(base)
    if (baseNodeId !== undefined) entry.baseNodeId = baseNodeId
    if (oursPath !== undefined) entry.oursPath = oursPath
    if (theirsPath !== undefined) entry.theirsPath = theirsPath
    this.conflicts.push(entry)
  }

  private appendGap(output: Value[], path: string, gap: number, ours: readonly Value[], theirs: readonly Value[]): void {
    const seen = new Map<string, Value>()
    const exact = new Set<string>()
    for (const item of ours) {
      output.push(item)
      exact.add(JSON.stringify(item))
      const key = id(item)
      if (key !== undefined) seen.set(key, item)
    }
    for (const item of theirs) {
      if (exact.has(JSON.stringify(item))) continue
      const key = id(item)
      if (key !== undefined && seen.has(key)) {
        this.conflict(pointer(path, gap), 'identity-collision', undefined)
        continue
      }
      output.push(item)
    }
  }

  private mergeArray(base: Value[], ours: Value[], theirs: Value[], path: string): Value[] {
    if (duplicateAmbiguity(base, ours, theirs)) {
      this.conflict(path, 'concurrent-sequence-edit', undefined)
      return base
    }
    const oursMatches = uniqueMatches(base, ours)
    const theirsMatches = uniqueMatches(base, theirs)
    if (orderConflict(base, oursMatches, theirsMatches)) {
      this.conflict(path, 'concurrent-sequence-edit', undefined)
      return base
    }
    const oursOrder = orderOf(oursMatches)
    const theirsOrder = orderOf(theirsMatches)
    const natural = base.map((_, at) => at)
    const chosen = equal(oursOrder as Value, natural as Value) ? theirsOrder : oursOrder
    const chosenSet = new Set(chosen)
    const order = [...chosen, ...natural.filter((at) => !chosenSet.has(at))]
    const oursGaps = additions(ours, oursMatches, base.length)
    const theirsGaps = additions(theirs, theirsMatches, base.length)
    const result: Value[] = []
    for (const index of order) {
      this.appendGap(result, path, index, oursGaps.get(index) ?? [], theirsGaps.get(index) ?? [])
      const oursAt = oursMatches.get(index)
      const theirsAt = theirsMatches.get(index)
      const merged = this.mergeValue(base[index], oursAt === undefined ? undefined : ours[oursAt],
        theirsAt === undefined ? undefined : theirs[theirsAt], pointer(path, index))
      if (merged !== undefined) result.push(merged)
    }
    this.appendGap(result, path, base.length, oursGaps.get(base.length) ?? [], theirsGaps.get(base.length) ?? [])
    return result
  }

  private mergeFields(base: Fields, ours: Fields, theirs: Fields, path: string): Fields {
    const output: Fields = {}
    for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
      const merged = this.mergeValue(base[key], ours[key], theirs[key], pointer(path, key))
      if (merged !== undefined) output[key] = merged
    }
    return output
  }

  private mergeChanged(base: Value | undefined, ours: Value | undefined,
    theirs: Value | undefined, path: string): Value | undefined {
    if (base === undefined || ours === undefined || theirs === undefined) {
      this.conflict(path, ours === undefined || theirs === undefined ? 'delete-edit' : 'both-changed', base)
      return base
    }
    if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) return this.mergeArray(base, ours, theirs, path)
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
  const extensions = options.extensions ?? []
  validateTree(base, undefined, undefined, extensions)
  validateTree(ours, undefined, undefined, extensions)
  validateTree(theirs, undefined, undefined, extensions)
  const planner = new MergePlanner()
  const merged = planner.mergeValue( semantic(JSON.parse(encodeTree(base)) as Value),
    semantic(JSON.parse(encodeTree(ours)) as Value), semantic(JSON.parse(encodeTree(theirs)) as Value), '')
  if (planner.conflicts.length > 0) return { status: 'conflicted', tree: null, conflicts: planner.conflicts }
  if (merged === undefined) throw new CarveMergeError('the merged root was removed')
  try { return { status: 'merged', tree: decodeTree(JSON.stringify(merged), undefined, extensions), conflicts: [] } }
  catch (error) {
    if (error instanceof CarveTreeError) return { status: 'conflicted', tree: null,
      conflicts: [{ path: error.path, reason: 'result-invalid' }] }
    throw error
  }
}
