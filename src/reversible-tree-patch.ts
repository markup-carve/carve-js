import type { DocumentNode } from './ast.ts'
import { encodeTree } from './ast-json.ts'
import { validateTree } from './ast-validate.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { CarveOptionError } from './options.ts'
import { applyPatch, CarvePatchError, diffTree, type PatchOperation, treeFingerprint } from './tree-patch.ts'

/** A serialized patch with both replay directions and complete endpoint digests (C2-T-070). */
export interface ReversibleTreePatch {
  version: 2
  forward: PatchOperation[]
  inverse: PatchOperation[]
  beforeFingerprint: string
  afterFingerprint: string
}

export type ReversiblePatchReason = 'unsupported-version' | 'invalid-patch' | 'stale-input' | 'replay-refused'
  | 'result-fingerprint-mismatch'

export class CarveReversiblePatchError extends Error {
  readonly path: string
  readonly reason: ReversiblePatchReason
  constructor(path: string, reason: ReversiblePatchReason) {
    super(`${path || '/'}: ${reason}`)
    this.name = 'CarveReversiblePatchError'
    this.path = path
    this.reason = reason
  }
}

export type TreeChange =
  | { kind: 'added' | 'removed', path: string, nodeType?: string }
  | { kind: 'moved', path: string, nodeType?: string, beforePath: string, afterPath: string }
  | { kind: 'changed', path: string, nodeType?: string, field: string }

type Value = null | boolean | number | string | Value[] | { [key: string]: Value }
const FINGERPRINT = /^sha256:[0-9a-f]{64}$/u
const POSITION_FIELDS = new Set(['pos', 'segments', 'srcByteLength'])
const OPAQUE_FIELDS = new Set(['data', 'attrs', 'props', 'payload', 'resources', 'metadata'])

function member(value: Value, field: string): Value | undefined {
  return value !== null && !Array.isArray(value) && typeof value === 'object' ? value[field] : undefined
}

function record(value: Value): value is { [key: string]: Value } {
  return value !== null && !Array.isArray(value) && typeof value === 'object'
}

function nodeType(value: Value): string | undefined {
  const type = member(value, 'type')
  return typeof type === 'string' ? type : undefined
}

function semantic(value: Value, astContext = true): Value {
  if (Array.isArray(value)) return value.map(child => semantic(child, astContext))
  if (value === null || typeof value !== 'object') return value
  const geometry = astContext && nodeType(value) !== undefined
  return Object.fromEntries(Object.entries(value).filter(([key]) => !geometry || !POSITION_FIELDS.has(key))
    .map(([key, child]) => [key, semantic(child, astContext && !OPAQUE_FIELDS.has(key))]))
}

function equal(left: Value, right: Value, astContext = true): boolean {
  return JSON.stringify(semantic(left, astContext)) === JSON.stringify(semantic(right, astContext))
}

function pointer(field: string): string {
  return field.replaceAll('~', '~0').replaceAll('/', '~1')
}

function hostId(value: Value): string | undefined {
  const identity = member(member(value, 'data') ?? null, 'carve.identity')
  const id = member(identity ?? null, 'id')
  return typeof id === 'string' ? id : undefined
}

function identityChanges(before: Value[], after: Value[], path: string, out: TreeChange[]): boolean {
  const oldIds = before.map(hostId)
  const newIds = after.map(hostId)
  if ([...oldIds, ...newIds].some(id => id === undefined)) return false
  if (new Set(oldIds).size !== before.length || new Set(newIds).size !== after.length) return false
  const oldById = new Map(oldIds.map((id, index) => [id, index]))
  if (oldById.size !== newIds.length || newIds.some(id => !oldById.has(id))) return false
  for (let index = 0; index < after.length; index++) {
    const previous = oldById.get(newIds[index])!
    if (previous !== index) out.push({ kind: 'moved', path: `${path}/${index}`, nodeType: nodeType(after[index]!)!,
      beforePath: `${path}/${previous}`, afterPath: `${path}/${index}` })
    fieldChanges(before[previous]!, after[index]!, `${path}/${index}`, out)
  }
  return true
}

function structuralMoves(before: Value[], after: Value[], path: string, out: TreeChange[]): boolean {
  if (before.length !== after.length || before.some(value => nodeType(value) === undefined)) return false
  const oldKeys = before.map(value => JSON.stringify(semantic(value)))
  const newKeys = after.map(value => JSON.stringify(semantic(value)))
  if (new Set(oldKeys).size !== before.length || new Set(newKeys).size !== after.length) return false
  const oldByKey = new Map(oldKeys.map((key, index) => [key, index]))
  if (newKeys.some(key => !oldByKey.has(key))) return false
  for (let index = 0; index < after.length; index++) {
    const previous = oldByKey.get(newKeys[index]!)!
    if (previous !== index) out.push({ kind: 'moved', path: `${path}/${index}`, nodeType: nodeType(after[index]!)!,
      beforePath: `${path}/${previous}`, afterPath: `${path}/${index}` })
  }
  return true
}

function hasDuplicateNodes(values: Value[]): boolean {
  if (values.some(value => nodeType(value) === undefined)) return false
  const keys = values.map(value => JSON.stringify(semantic(value)))
  return new Set(keys).size !== values.length
}

function recordChanges(before: { [key: string]: Value }, after: { [key: string]: Value },
  path: string, out: TreeChange[], astContext: boolean): void {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    if (astContext && nodeType(after) !== undefined && (POSITION_FIELDS.has(key) || key === 'type')) continue
    compareRecordField(before, after, key, path, out, astContext)
  }
}

function compareRecordField(before: { [key: string]: Value }, after: { [key: string]: Value }, key: string,
  path: string, out: TreeChange[], astContext: boolean): void {
  const old = before[key]
  const next = after[key]
  const childContext = astContext && !OPAQUE_FIELDS.has(key)
  if (old !== undefined && next !== undefined && (Array.isArray(old) && Array.isArray(next)
    || nodeType(old) !== undefined && nodeType(old) === nodeType(next))) {
    fieldChanges(old, next, `${path}/${pointer(key)}`, out, childContext)
    return
  }
  if (old !== undefined && next !== undefined && equal(old, next, childContext)) return
  const type = astContext ? nodeType(after) : undefined
  out.push({ kind: 'changed', path, ...(type ? { nodeType: type } : {}), field: key })
}

function fieldChanges(before: Value, after: Value, path: string, out: TreeChange[], astContext = true): void {
  if (equal(before, after, astContext)) return
  if (Array.isArray(before) && Array.isArray(after)) {
    arrayChanges(before, after, path, out, astContext)
    return
  }
  if (record(before) && record(after) && (!astContext || nodeType(before) === nodeType(after))) {
    recordChanges(before, after, path, out, astContext)
    return
  }
  if (astContext && nodeType(before) !== undefined && nodeType(after) !== undefined) {
    out.push({ kind: 'removed', path, nodeType: nodeType(before)! })
    out.push({ kind: 'added', path, nodeType: nodeType(after)! })
    return
  }
  const type = nodeType(after)
  out.push({ kind: 'changed', path, ...(type ? { nodeType: type } : {}), field: path.split('/').at(-1) ?? 'value' })
}

function arrayChanges(before: Value[], after: Value[], path: string, out: TreeChange[], astContext: boolean): void {
  if (astContext && identityChanges(before, after, path, out)) return
  if (astContext && structuralMoves(before, after, path, out)) return
  const ambiguous = astContext && (hasDuplicateNodes(before) || hasDuplicateNodes(after))
  let head = 0
  while (head < before.length && head < after.length && equal(before[head]!, after[head]!, astContext)) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head
    && equal(before[before.length - 1 - tail]!, after[after.length - 1 - tail]!, astContext)) tail++
  const oldEnd = before.length - tail
  const newEnd = after.length - tail
  arrayMiddleChanges(before, after, path, out, astContext, head, oldEnd, newEnd, ambiguous)
}

function arrayMiddleChanges(before: Value[], after: Value[], path: string, out: TreeChange[], astContext: boolean,
  head: number, oldEnd: number, newEnd: number, ambiguous: boolean): void {
  const paired = ambiguous ? 0 : Math.min(oldEnd - head, newEnd - head)
  for (let index = 0; index < paired; index++) {
    fieldChanges(before[head + index]!, after[head + index]!, `${path}/${head + index}`, out, astContext)
  }
  for (let index = head + paired; index < oldEnd; index++) {
    const type = nodeType(before[index]!)
    out.push({ kind: 'removed', path: `${path}/${index}`, ...(type ? { nodeType: type } : {}) })
  }
  for (let index = head + paired; index < newEnd; index++) {
    const type = nodeType(after[index]!)
    out.push({ kind: 'added', path: `${path}/${index}`, ...(type ? { nodeType: type } : {}) })
  }
}

function validPatch(patch: ReversibleTreePatch): void {
  if (patch === null || typeof patch !== 'object') throw new CarveReversiblePatchError('', 'invalid-patch')
  if (patch.version !== 2) throw new CarveReversiblePatchError('/version', 'unsupported-version')
  for (const field of ['beforeFingerprint', 'afterFingerprint'] as const) {
    if (typeof patch[field] !== 'string' || !FINGERPRINT.test(patch[field])) {
      throw new CarveReversiblePatchError(`/${field}`, 'invalid-patch')
    }
  }
  for (const field of ['forward', 'inverse'] as const) {
    if (!Array.isArray(patch[field])) throw new CarveReversiblePatchError(`/${field}`, 'invalid-patch')
  }
}

/** Replay only after the input digest matches; check the result before returning it. */
export function applyReversibleTreePatch(tree: DocumentNode, patch: ReversibleTreePatch,
  direction: 'forward' | 'inverse', options?: { extensions?: readonly ExtensionDefinition[] }): DocumentNode {
  if (direction !== 'forward' && direction !== 'inverse') throw new CarveOptionError('direction', 'forward or inverse required')
  validateTree(tree, undefined, undefined, options?.extensions ?? [])
  validPatch(patch)
  const inputField = direction === 'forward' ? 'beforeFingerprint' : 'afterFingerprint'
  const outputField = direction === 'forward' ? 'afterFingerprint' : 'beforeFingerprint'
  if (treeFingerprint(tree) !== patch[inputField]) throw new CarveReversiblePatchError('', 'stale-input')
  let result: DocumentNode
  try {
    result = applyPatch(tree, patch[direction], options?.extensions ? { extensions: options.extensions } : {})
  } catch (error) {
    if (error instanceof CarvePatchError) {
      const path = error.reason.startsWith('the result is no tree') ? `/result${error.path}` : `/${direction}${error.path}`
      throw new CarveReversiblePatchError(path, 'replay-refused')
    }
    throw error
  }
  if (treeFingerprint(result) !== patch[outputField]) {
    throw new CarveReversiblePatchError(`/${outputField}`, 'result-fingerprint-mismatch')
  }
  return result
}

/** Create forward and inverse JSON Patch lists, verified against both complete trees. */
export function createReversibleTreePatch(before: DocumentNode, after: DocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): ReversibleTreePatch {
  validateTree(before, undefined, undefined, options?.extensions ?? [])
  validateTree(after, undefined, undefined, options?.extensions ?? [])
  const patch: ReversibleTreePatch = { version: 2, forward: diffTree(before, after), inverse: diffTree(after, before),
    beforeFingerprint: treeFingerprint(before), afterFingerprint: treeFingerprint(after) }
  applyReversibleTreePatch(before, patch, 'forward', options)
  applyReversibleTreePatch(after, patch, 'inverse', options)
  return patch
}

/** Semantic changes in the encoded tree; source positions alone do not produce entries. */
export function summarizeTreeChanges(before: DocumentNode, after: DocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): TreeChange[] {
  validateTree(before, undefined, undefined, options?.extensions ?? [])
  validateTree(after, undefined, undefined, options?.extensions ?? [])
  const out: TreeChange[] = []
  fieldChanges(JSON.parse(encodeTree(before)) as Value, JSON.parse(encodeTree(after)) as Value, '', out)
  return out
}
