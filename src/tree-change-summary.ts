import type { DocumentNode, Node } from './ast.ts'
import { encodeTree } from './ast-json.ts'
import { AST_RESULTS } from './ast-tables.ts'

/** Semantic tree changes, independent of JSON Patch operation grouping (C2-T-073). */
export type TreeChange =
  | { kind: 'added' | 'removed', path: string, nodeType?: Node['type'] }
  | { kind: 'moved', path: string, nodeType?: Node['type'], beforePath: string, afterPath: string }
  | { kind: 'changed', path: string, nodeType?: Node['type'], field: string }

// Used only for encoded trees after validateTree; AST_RESULTS guards node-specific handling.
type Value = null | boolean | number | string | Value[] | { [key: string]: Value }
type ObjectValue = { [key: string]: Value }
interface Match { old: number, next: number, byId: boolean, duplicate?: boolean }
interface Indexed { value: Value, index: number, shape: string, content: string, type?: string }
interface Candidate { old: number, next: number, score: number }
interface StablePath { length: number, fixed: number, index: number }
interface LocatedNode { path: string, value: Value, key: string, type: Node['type'] }
const GEOMETRY = new Set(['pos', 'segments', 'srcByteLength'])
const OPAQUE = new Set(['data', 'attrs', 'props', 'payload', 'resources'])

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('inconsistent tree comparison')
  return value
}

function record(value: Value): value is ObjectValue {
  return value !== null && !Array.isArray(value) && typeof value === 'object'
}

function pointer(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1')
}

function textContent(value: Value): string {
  if (Array.isArray(value)) return value.map(textContent).join('')
  if (!record(value)) return ''
  if (value['type'] === 'text' && typeof value['value'] === 'string') return value['value']
  return textContent(value['children'] ?? null)
}

function structure(value: Value): Value {
  if (Array.isArray(value)) return value.map(structure)
  if (!record(value)) return typeof value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !GEOMETRY.has(key))
    .map(([key, child]) => [key, key === 'type' ? child : structure(child)]))
}

function indexed(value: Value, index: number): Indexed {
  const type = record(value) && typeof value['type'] === 'string' ? value['type'] : undefined
  return { value, index, shape: JSON.stringify(structure(value)), content: textContent(value),
    ...(type === undefined ? {} : { type }) }
}

function likeness(before: Indexed, after: Indexed): number {
  if (before.type === undefined || before.type !== after.type) return 0
  const left = before.content
  const right = after.content
  let prefix = 0
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++
  let suffix = 0
  while (suffix < left.length - prefix && suffix < right.length - prefix
    && left[left.length - suffix - 1] === right[right.length - suffix - 1]) suffix++
  return prefix + suffix + Number(before.shape === after.shape)
}

function isNodeType(value: string): value is Node['type'] {
  return AST_RESULTS.has(value)
}

function pathOrder(left: string, right: string, later: Value): number {
  const a = left.split('/')
  const b = right.split('/')
  let parent: Value | undefined = later
  for (let index = 1; index < Math.min(a.length, b.length); index++) {
    const x = defined(a[index])
    const y = defined(b[index])
    const rawX = x.replaceAll('~1', '/').replaceAll('~0', '~')
    const rawY = y.replaceAll('~1', '/').replaceAll('~0', '~')
    if (x === y) {
      parent = Array.isArray(parent) ? parent[Number(x)] : parent !== undefined && record(parent) ? parent[rawX] : undefined
      continue
    }
    if (Array.isArray(parent)) return Number(x) - Number(y)
    return rawX < rawY ? -1 : 1
  }
  return a.length - b.length
}

function canDescend(old: Value | undefined, next: Value | undefined, ast: boolean): boolean {
  if (!ast || old === undefined || next === undefined) return false
  if (record(old) && record(next)) return true
  if (!Array.isArray(old) || !Array.isArray(next)) return false
  const entries = [...old, ...next]
  const nodes = entries.some(value => record(value) && typeof value['type'] === 'string')
  return nodes || old.length === next.length && entries.some(record)
}

class Summary {
  readonly changes: TreeChange[] = []
  private readonly identity: boolean
  /** Later-tree path to the earlier-tree path it was compared with. */
  private readonly paired = new Map<string, string>()

  constructor(before: DocumentNode, after: DocumentNode) {
    const declared = (tree: DocumentNode): boolean => tree.extensions?.some(extension =>
      extension.name === 'carve.identity' && extension.version === '1') === true
    this.identity = declared(before) && declared(after)
  }

  private nodeType(value: Value, ast: boolean): Node['type'] | undefined {
    if (!ast || !record(value)) return undefined
    const type = value['type']
    return typeof type === 'string' && isNodeType(type) ? type : undefined
  }

  private semantic(value: Value, ast: boolean): Value {
    if (Array.isArray(value)) return value.map(item => this.semantic(item, ast))
    if (!record(value)) return value
    const node = this.nodeType(value, ast) !== undefined
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !node || !GEOMETRY.has(key))
      .map(([key, child]) => [key, this.semantic(child, ast && (!node || !OPAQUE.has(key)))]))
  }

  private equal(before: Value, after: Value, ast: boolean): boolean {
    return JSON.stringify(this.semantic(before, ast)) === JSON.stringify(this.semantic(after, ast))
  }

  private hostId(value: Value): string | undefined {
    if (!this.identity || !record(value)) return undefined
    const data = value['data']
    if (data === undefined || !record(data)) return undefined
    const identity = data['carve.identity']
    if (identity === undefined || !record(identity)) return undefined
    const id = identity['id']
    return typeof id === 'string' ? id : undefined
  }

  private key(value: Value): string {
    const id = this.hostId(value)
    return id === undefined ? `shape:${JSON.stringify(this.semantic(value, true))}` : `id:${id}`
  }

  private match(before: Value[], after: Value[]): Match[] {
    const oldKeys = before.map(value => this.key(value))
    const newKeys = after.map(value => this.key(value))
    const shifted = this.singleShift(oldKeys, newKeys)
    if (shifted !== undefined) return shifted
    const oldCounts = new Map<string, number>()
    const newCounts = new Map<string, number>()
    oldKeys.forEach(key => oldCounts.set(key, (oldCounts.get(key) ?? 0) + 1))
    newKeys.forEach(key => newCounts.set(key, (newCounts.get(key) ?? 0) + 1))
    const oldIndex = new Map(oldKeys.map((key, index) => [key, index]))
    const anchors: Match[] = []
    newKeys.forEach((key, next) => {
      if (oldCounts.get(key) !== 1 || newCounts.get(key) !== 1) return
      const old = oldIndex.get(key)
      if (old !== undefined) anchors.push({ old, next, byId: key.startsWith('id:') })
    })
    const duplicates = this.pairedDuplicates(oldKeys, newKeys, oldCounts, newCounts, anchors)
    const byNext = new Map(duplicates.map(match => [match.next, match]))
    const matches: Match[] = [...anchors, ...duplicates]
    newKeys.forEach((key, next) => {
      if (oldCounts.get(key) === 1 && newCounts.get(key) === 1 || byNext.has(next)) return
      if (oldKeys[next] === key) matches.push({ old: next, next, byId: false, duplicate: true })
    })
    return matches.sort((a, b) => a.next - b.next)
  }

  private singleShift(oldKeys: string[], newKeys: string[]): Match[] | undefined {
    const delta = newKeys.length - oldKeys.length
    if (Math.abs(delta) !== 1) return undefined
    const matches: Match[] = []
    let old = 0
    let next = 0
    let skipped = false
    while (old < oldKeys.length && next < newKeys.length) {
      if (oldKeys[old] === newKeys[next]) {
        matches.push({ old, next, byId: defined(oldKeys[old]).startsWith('id:'), duplicate: true })
        old++
        next++
      } else if (skipped) return undefined
      else if (delta > 0) { next++; skipped = true }
      else { old++; skipped = true }
    }
    return matches
  }

  private pairedDuplicates(oldKeys: string[], newKeys: string[], oldCounts: ReadonlyMap<string, number>,
    newCounts: ReadonlyMap<string, number>, anchors: readonly Match[]): Match[] {
    const positions = (keys: string[]): Map<string, number[]> => {
      const found = new Map<string, number[]>()
      keys.forEach((key, index) => {
        const entries = found.get(key) ?? []
        entries.push(index)
        found.set(key, entries)
      })
      return found
    }
    const oldPositions = positions(oldKeys)
    const newPositions = positions(newKeys)
    const candidates: Match[] = []
    for (const [key, count] of oldCounts) {
      if (count < 2 || count !== newCounts.get(key)) continue
      defined(oldPositions.get(key)).forEach((old, index) => candidates.push({ old,
        next: defined(defined(newPositions.get(key))[index]), byId: false, duplicate: true }))
    }
    return this.nonCrossingDuplicates(candidates, anchors)
  }

  private nonCrossingDuplicates(candidates: Match[], anchors: readonly Match[]): Match[] {
    const ordered = [...candidates, ...anchors].sort((a, b) => a.old - b.old)
    const prefix: number[] = []
    const suffix: number[] = []
    ordered.forEach((match, index) => { prefix[index] = Math.max(prefix[index - 1] ?? -1, match.next) })
    for (let index = ordered.length - 1; index >= 0; index--) {
      suffix[index] = Math.min(suffix[index + 1] ?? Infinity, defined(ordered[index]).next)
    }
    return ordered.filter((match, index) => match.duplicate && (prefix[index - 1] ?? -1) < match.next
      && (suffix[index + 1] ?? Infinity) > match.next)
  }

  private nodeChange(kind: 'added' | 'removed', value: Value, path: string): void {
    const type = this.nodeType(value, true)
    this.changes.push({ kind, path, ...(type ? { nodeType: type } : {}) })
  }

  private move(match: Match, after: Value[], path: string, beforePath: string): void {
    const to = `${path}/${match.next}`
    const from = `${beforePath}/${match.old}`
    const type = this.nodeType(defined(after[match.next]), true)
    this.changes.push({ kind: 'moved', path: to, beforePath: from, afterPath: to,
      ...(type ? { nodeType: type } : {}) })
  }

  private movingMatches(matches: Match[]): ReadonlySet<number> {
    const unique = matches.filter(match => !match.duplicate)
    const empty: StablePath = { length: 0, fixed: 0, index: -1 }
    const width = unique.reduce((maximum, match) => Math.max(maximum, match.old), -1) + 2
    const best = Array<StablePath>(width).fill(empty)
    const previous = Array<number>(unique.length).fill(-1)
    const better = (left: StablePath, right: StablePath): boolean => left.length > right.length
      || left.length === right.length && left.fixed > right.fixed
    let overall = empty
    for (const [index, match] of unique.entries()) {
      let prior = empty
      for (let at = match.old; at > 0; at -= at & -at) if (better(defined(best[at]), prior)) prior = defined(best[at])
      const current: StablePath = { length: prior.length + 1,
        fixed: prior.fixed + Number(match.old === match.next), index }
      previous[index] = prior.index
      for (let at = match.old + 1; at < best.length; at += at & -at) {
        if (better(current, defined(best[at]))) best[at] = current
      }
      if (better(current, overall)) overall = current
    }
    const stable = new Set<number>()
    for (let index = overall.index; index >= 0; index = defined(previous[index])) stable.add(index)
    return new Set(unique.flatMap((match, index) => stable.has(index) ? [] : [match.next]))
  }

  private matchedChanges(before: Value[], after: Value[], path: string, beforePath: string, matches: Match[]): void {
    const moving = this.movingMatches(matches)
    for (const match of matches) {
      if (moving.has(match.next)) this.move(match, after, path, beforePath)
      if (match.byId) this.compare(defined(before[match.old]), defined(after[match.next]),
        `${path}/${match.next}`, true, `${beforePath}/${match.old}`)
    }
  }

  private unmatched(before: Value[], after: Value[], path: string, beforePath: string,
    matches: Match[], duplicates: ReadonlySet<string>): void {
    const oldUsed = new Set(matches.map(match => match.old))
    const newUsed = new Set(matches.map(match => match.next))
    const oldRest = before.flatMap((value, index) => oldUsed.has(index) ? [] : [indexed(value, index)])
    const newRest = after.flatMap((value, index) => newUsed.has(index) ? [] : [indexed(value, index)])
    const aligned = oldRest.flatMap(old => {
      const next = newRest.find(item => item.index === old.index)
      const oldChildren = record(old.value) ? old.value['children'] : undefined
      const newChildren = next !== undefined && record(next.value) ? next.value['children'] : undefined
      const emptied = Array.isArray(oldChildren) && Array.isArray(newChildren)
        && (oldChildren.length === 0 || newChildren.length === 0)
      return next !== undefined && old.type !== undefined && old.type === next.type
        && (duplicates.has(this.key(old.value)) || duplicates.has(this.key(next.value)) || emptied)
        ? [{ old: old.index, next: next.index, byId: false }] : []
    })
    const alignedOld = new Set(aligned.map(pair => pair.old))
    const alignedNew = new Set(aligned.map(pair => pair.next))
    const eligibleOld = oldRest.filter(item => !alignedOld.has(item.index) && !duplicates.has(this.key(item.value)))
    const eligibleNew = newRest.filter(item => !alignedNew.has(item.index) && !duplicates.has(this.key(item.value)))
    const pairs = [...aligned, ...this.editPairs(eligibleOld, eligibleNew, matches.length > 0)]
    const pairedOld = new Set(pairs.map(pair => pair.old))
    const pairedNew = new Set(pairs.map(pair => pair.next))
    for (const pair of pairs) {
      this.compare(defined(before[pair.old]), defined(after[pair.next]), `${path}/${pair.next}`, true, `${beforePath}/${pair.old}`)
    }
    for (const item of oldRest) if (!pairedOld.has(item.index)) this.nodeChange('removed', item.value, `${beforePath}/${item.index}`)
    for (const item of newRest) if (!pairedNew.has(item.index)) this.nodeChange('added', item.value, `${path}/${item.index}`)
  }

  private bestEdit(old: Indexed, byIndex: ReadonlyMap<number, Indexed>, shift: number): Candidate | undefined {
    let best: Candidate | undefined
    let tied = false
    for (const center of [old.index, old.index + shift]) {
      for (let delta = -3; delta <= 3; delta++) {
        const next = byIndex.get(center + delta)
        if (next === undefined) continue
        const score = likeness(old, next)
        if (score > (best?.score ?? 0)) { best = { old: old.index, next: next.index, score }; tied = false }
        else if (score > 0 && score === best?.score && next.index !== best.next) tied = true
      }
    }
    return tied ? undefined : best
  }

  private editPairs(oldRest: Indexed[], newRest: Indexed[], anchored: boolean): Match[] {
    if (!anchored && oldRest.length === newRest.length) {
      return oldRest.map((old, index) => ({ old: old.index, next: defined(newRest[index]).index, byId: false }))
    }
    const byIndex = new Map(newRest.map(item => [item.index, item]))
    const shift = newRest.length - oldRest.length
    const candidates = oldRest.flatMap(old => {
      const best = this.bestEdit(old, byIndex, shift)
      return best === undefined || best.score <= 1 && old.content !== '' && best.old !== best.next ? [] : [best]
    })
    candidates.sort((a, b) => b.score - a.score)
    const usedNew = new Set<number>()
    const pairs: Match[] = []
    for (const candidate of candidates) {
      if (usedNew.has(candidate.next)) continue
      pairs.push({ old: candidate.old, next: candidate.next, byId: false })
      usedNew.add(candidate.next)
    }
    return pairs
  }

  private nodeArray(before: Value[], after: Value[], path: string, beforePath: string): void {
    const matches = this.match(before, after)
    const oldKeys = before.map(value => this.key(value))
    const newKeys = after.map(value => this.key(value))
    const counts = new Map<string, number>()
    for (const key of [...oldKeys, ...newKeys]) counts.set(key, (counts.get(key) ?? 0) + 1)
    const duplicates = new Set([...counts].filter(([, count]) => count > 2).map(([key]) => key))
    this.matchedChanges(before, after, path, beforePath, matches)
    this.unmatched(before, after, path, beforePath, matches, duplicates)
  }

  private field(before: ObjectValue, after: ObjectValue, key: string, path: string,
    ast: boolean, beforePath: string): void {
    const old = before[key]
    const next = after[key]
    const childAst = ast && (this.nodeType(after, ast) === undefined || !OPAQUE.has(key))
    if (canDescend(old, next, childAst)) {
      this.compare(defined(old), defined(next), `${path}/${pointer(key)}`, childAst, `${beforePath}/${pointer(key)}`)
      return
    }
    if (old !== undefined && next !== undefined && this.equal(old, next, childAst)) return
    const type = this.nodeType(after, ast)
    this.changes.push({ kind: 'changed', path, field: key, ...(type ? { nodeType: type } : {}) })
  }

  private fields(before: ObjectValue, after: ObjectValue, path: string, ast: boolean, beforePath: string): void {
    const node = this.nodeType(after, ast) !== undefined
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (node && (key === 'type' || GEOMETRY.has(key))) continue
      this.field(before, after, key, path, ast, beforePath)
    }
  }

  compare(before: Value, after: Value, path: string, ast: boolean, beforePath = path): void {
    this.paired.set(path, beforePath)
    if (this.equal(before, after, ast)) return
    if (Array.isArray(before) && Array.isArray(after) && ast) {
      if ([...before, ...after].some(value => this.nodeType(value, true) !== undefined)) {
        this.nodeArray(before, after, path, beforePath)
      } else {
        before.forEach((value, index) => this.compare(value, defined(after[index]),
          `${path}/${index}`, true, `${beforePath}/${index}`))
      }
      return
    }
    if (record(before) && record(after)) {
      const oldType = this.nodeType(before, ast)
      const newType = this.nodeType(after, ast)
      if (oldType !== undefined && newType !== undefined && oldType !== newType) {
        this.nodeChange('removed', before, beforePath)
        this.nodeChange('added', after, path)
        return
      }
      this.fields(before, after, path, ast, beforePath)
    }
  }

  private locate(value: Value, path: string, ast: boolean, found: LocatedNode[]): void {
    if (Array.isArray(value)) {
      value.forEach((child, index) => this.locate(child, `${path}/${index}`, ast, found))
      return
    }
    if (!record(value)) return
    const type = this.nodeType(value, ast)
    if (type !== undefined) found.push({ path, value, key: this.key(value), type })
    for (const [field, child] of Object.entries(value)) {
      if (type !== undefined && OPAQUE.has(field)) continue
      this.locate(child, `${path}/${pointer(field)}`, ast, found)
    }
  }

  private crossParentPair(change: TreeChange, oldByPath: ReadonlyMap<string, LocatedNode>,
    newByKey: ReadonlyMap<string, LocatedNode>, oldCounts: ReadonlyMap<string, number>,
    newCounts: ReadonlyMap<string, number>, additions: ReadonlyMap<string, TreeChange>):
    { old: LocatedNode, next: LocatedNode, addition: TreeChange } | undefined {
    if (change.kind !== 'removed') return undefined
    const old = oldByPath.get(change.path)
    if (old === undefined || oldCounts.get(old.key) !== 1 || newCounts.get(old.key) !== 1) return undefined
    const next = newByKey.get(old.key)
    if (next === undefined || next.type !== old.type) return undefined
    const parent = (path: string): string => path.slice(0, path.lastIndexOf('/'))
    // Compare the paired parents, not their paths: reordered parents can share a path.
    if (this.paired.get(parent(next.path)) === parent(old.path)) return undefined
    const addition = additions.get(next.path)
    return addition === undefined ? undefined : { old, next, addition }
  }

  reconcileCrossParentMoves(before: Value, after: Value): void {
    if (!this.changes.some(change => change.kind === 'removed')
      || !this.changes.some(change => change.kind === 'added')) return
    const oldNodes: LocatedNode[] = []
    const newNodes: LocatedNode[] = []
    this.locate(before, '', true, oldNodes)
    this.locate(after, '', true, newNodes)
    const counts = (nodes: LocatedNode[]): Map<string, number> => {
      const result = new Map<string, number>()
      for (const node of nodes) result.set(node.key, (result.get(node.key) ?? 0) + 1)
      return result
    }
    const oldCounts = counts(oldNodes)
    const newCounts = counts(newNodes)
    const oldByPath = new Map(oldNodes.map(node => [node.path, node]))
    const newByKey = new Map(newNodes.map(node => [node.key, node]))
    const additions = new Map(this.changes.filter(change => change.kind === 'added')
      .map(change => [change.path, change]))
    const remove = new Set<TreeChange>()
    const moved: { old: LocatedNode, next: LocatedNode }[] = []
    for (const change of this.changes) {
      const pair = this.crossParentPair(change, oldByPath, newByKey, oldCounts, newCounts, additions)
      if (pair === undefined) continue
      remove.add(change)
      remove.add(pair.addition)
      moved.push(pair)
    }
    if (moved.length === 0) return
    this.changes.splice(0, this.changes.length, ...this.changes.filter(change => !remove.has(change)))
    for (const { old, next } of moved) {
      this.changes.push({ kind: 'moved', path: next.path, beforePath: old.path, afterPath: next.path,
        nodeType: next.type })
      if (this.hostId(old.value) !== undefined) this.compare(old.value, next.value, next.path, true, old.path)
    }
  }
}

export function semanticTreeChanges(before: DocumentNode, after: DocumentNode): TreeChange[] {
  const summary = new Summary(before, after)
  const later = JSON.parse(encodeTree(after)) as Value
  const earlier = JSON.parse(encodeTree(before)) as Value
  summary.compare(earlier, later, '', true)
  summary.reconcileCrossParentMoves(earlier, later)
  return summary.changes.sort((a, b) => pathOrder(a.path, b.path, later))
}
