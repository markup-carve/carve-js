import type { DocumentNode, Node } from './ast.ts'
import { encodeTree } from './ast-json.ts'

/** Semantic tree changes, independent of JSON Patch operation grouping (C2-T-073). */
export type TreeChange =
  | { kind: 'added' | 'removed', path: string, nodeType?: Node['type'] }
  | { kind: 'moved', path: string, nodeType?: Node['type'], beforePath: string, afterPath: string }
  | { kind: 'changed', path: string, nodeType?: Node['type'], field: string }

type Value = null | boolean | number | string | Value[] | { [key: string]: Value }
type ObjectValue = { [key: string]: Value }
interface Match { old: number, next: number, byId: boolean }
const GEOMETRY = new Set(['pos', 'segments', 'srcByteLength'])
const OPAQUE = new Set(['data', 'attrs', 'props', 'payload', 'resources'])

function record(value: Value): value is ObjectValue {
  return value !== null && !Array.isArray(value) && typeof value === 'object'
}

function pointer(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1')
}

class Summary {
  readonly changes: TreeChange[] = []

  private nodeType(value: Value, ast: boolean): Node['type'] | undefined {
    if (!ast || !record(value)) return undefined
    return typeof value['type'] === 'string' ? value['type'] as Node['type'] : undefined
  }

  private semantic(value: Value, ast: boolean): Value {
    if (Array.isArray(value)) return value.map(item => this.semantic(item, ast))
    if (!record(value)) return value
    const node = this.nodeType(value, ast) !== undefined
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !node || !GEOMETRY.has(key))
      .map(([key, child]) => [key, this.semantic(child, ast && !OPAQUE.has(key))]))
  }

  private equal(before: Value, after: Value, ast: boolean): boolean {
    return JSON.stringify(this.semantic(before, ast)) === JSON.stringify(this.semantic(after, ast))
  }

  private hostId(value: Value): string | undefined {
    if (!record(value)) return undefined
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
    const oldCounts = new Map<string, number>()
    const newCounts = new Map<string, number>()
    oldKeys.forEach(key => oldCounts.set(key, (oldCounts.get(key) ?? 0) + 1))
    newKeys.forEach(key => newCounts.set(key, (newCounts.get(key) ?? 0) + 1))
    const oldIndex = new Map(oldKeys.map((key, index) => [key, index]))
    const matches: Match[] = []
    newKeys.forEach((key, next) => {
      if (oldCounts.get(key) !== 1 || newCounts.get(key) !== 1) return
      const old = oldIndex.get(key)
      if (old !== undefined) matches.push({ old, next, byId: key.startsWith('id:') })
    })
    return matches
  }

  private nodeChange(kind: 'added' | 'removed', value: Value, path: string): void {
    const type = this.nodeType(value, true)
    this.changes.push({ kind, path, ...(type ? { nodeType: type } : {}) })
  }

  private move(match: Match, after: Value[], path: string): void {
    const to = `${path}/${match.next}`
    const from = `${path}/${match.old}`
    const type = this.nodeType(after[match.next]!, true)
    this.changes.push({ kind: 'moved', path: to, beforePath: from, afterPath: to,
      ...(type ? { nodeType: type } : {}) })
  }

  private matchedChanges(before: Value[], after: Value[], path: string, matches: Match[]): void {
    let maximum = -1
    for (const match of matches) {
      if (match.old < maximum) this.move(match, after, path)
      maximum = Math.max(maximum, match.old)
      if (match.byId) this.compare(before[match.old]!, after[match.next]!, `${path}/${match.next}`, true)
    }
  }

  private unmatched(before: Value[], after: Value[], path: string, matches: Match[], ambiguous: boolean): void {
    const oldUsed = new Set(matches.map(match => match.old))
    const newUsed = new Set(matches.map(match => match.next))
    const oldRest = before.flatMap((value, index) => oldUsed.has(index) ? [] : [{ value, index }])
    const newRest = after.flatMap((value, index) => newUsed.has(index) ? [] : [{ value, index }])
    const paired = ambiguous ? 0 : Math.min(oldRest.length, newRest.length)
    for (let index = 0; index < paired; index++) {
      this.compare(oldRest[index]!.value, newRest[index]!.value, `${path}/${newRest[index]!.index}`, true)
    }
    for (const item of oldRest.slice(paired)) this.nodeChange('removed', item.value, `${path}/${item.index}`)
    for (const item of newRest.slice(paired)) this.nodeChange('added', item.value, `${path}/${item.index}`)
  }

  private nodeArray(before: Value[], after: Value[], path: string): void {
    const matches = this.match(before, after)
    const oldKeys = before.map(value => this.key(value))
    const newKeys = after.map(value => this.key(value))
    const ambiguous = new Set(oldKeys).size !== before.length || new Set(newKeys).size !== after.length
    this.matchedChanges(before, after, path, matches)
    this.unmatched(before, after, path, matches, ambiguous)
  }

  private field(before: ObjectValue, after: ObjectValue, key: string, path: string, ast: boolean): void {
    const old = before[key]
    const next = after[key]
    const childAst = ast && !OPAQUE.has(key)
    if (old !== undefined && next !== undefined && (childAst && record(old) && record(next)
      || Array.isArray(old) && Array.isArray(next) && childAst
      && [...old, ...next].some(value => this.nodeType(value, childAst) !== undefined))) {
      this.compare(old, next, `${path}/${pointer(key)}`, childAst)
      return
    }
    if (old !== undefined && next !== undefined && this.equal(old, next, childAst)) return
    const type = this.nodeType(after, ast)
    this.changes.push({ kind: 'changed', path, field: key, ...(type ? { nodeType: type } : {}) })
  }

  private fields(before: ObjectValue, after: ObjectValue, path: string, ast: boolean): void {
    const node = this.nodeType(after, ast) !== undefined
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (node && (key === 'type' || GEOMETRY.has(key))) continue
      this.field(before, after, key, path, ast)
    }
  }

  compare(before: Value, after: Value, path: string, ast: boolean): void {
    if (this.equal(before, after, ast)) return
    if (Array.isArray(before) && Array.isArray(after) && ast) {
      this.nodeArray(before, after, path)
      return
    }
    if (record(before) && record(after)) {
      const oldType = this.nodeType(before, ast)
      const newType = this.nodeType(after, ast)
      if (oldType !== undefined && newType !== undefined && oldType !== newType) {
        this.nodeChange('removed', before, path)
        this.nodeChange('added', after, path)
        return
      }
      this.fields(before, after, path, ast)
    }
  }
}

export function semanticTreeChanges(before: DocumentNode, after: DocumentNode): TreeChange[] {
  const summary = new Summary()
  summary.compare(JSON.parse(encodeTree(before)) as Value, JSON.parse(encodeTree(after)) as Value, '', true)
  return summary.changes
}
