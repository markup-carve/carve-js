import type { DocumentNode } from './ast.ts'
import { CarveError } from './error.ts'
import { validateTree } from './ast-validate.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { CarveOptionError } from './options.ts'
import { applyPatch, CarvePatchError, diffTree, malformedPatchOperationField, type PatchOperation, treeFingerprint } from './tree-patch.ts'
import { semanticTreeChanges, type TreeChange } from './tree-change-summary.ts'

/** A serialized patch with both replay directions and complete endpoint digests (C2-T-070). */
export interface ReversibleTreePatch {
  version: 2
  forward: PatchOperation[]
  inverse: PatchOperation[]
  beforeFingerprint: string
  afterFingerprint: string
}

/** C2-T-071: the direction `applyReversibleTreePatch` replays. */
export type PatchDirection = 'forward' | 'inverse'

export type ReversiblePatchReason = 'unsupported-version' | 'invalid-patch' | 'stale-input' | 'replay-refused'
  | 'result-fingerprint-mismatch'

export class CarveReversiblePatchError extends CarveError {
  override readonly name = 'CarveReversiblePatchError'
  readonly path: string
  readonly reason: ReversiblePatchReason
  constructor(path: string, reason: ReversiblePatchReason) {
    super(`${path || '/'}: ${reason}`)
    this.path = path
    this.reason = reason
  }
}

export type { TreeChange } from './tree-change-summary.ts'

const FINGERPRINT = /^sha256:[0-9a-f]{64}$/u

function validOperations(field: 'forward' | 'inverse', operations: PatchOperation[]): void {
  for (const [index, operation] of operations.entries()) {
    let encoded: string | undefined
    try {
      encoded = JSON.stringify(operation)
    } catch {
      throw new CarveReversiblePatchError(`/${field}/${index}/value`, 'invalid-patch')
    }
    if (encoded === undefined) throw new CarveReversiblePatchError(`/${field}/${index}/op`, 'invalid-patch')
    const invalid = malformedPatchOperationField(operation)
    if (invalid !== undefined) throw new CarveReversiblePatchError(`/${field}/${index}/${invalid}`, 'invalid-patch')
  }
}

function validPatch(patch: ReversibleTreePatch): void {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new CarveReversiblePatchError('', 'invalid-patch')
  }
  if (!Number.isSafeInteger(patch.version)) throw new CarveReversiblePatchError('/version', 'invalid-patch')
  if (patch.version !== 2) throw new CarveReversiblePatchError('/version', 'unsupported-version')
  for (const field of ['beforeFingerprint', 'afterFingerprint'] satisfies (keyof ReversibleTreePatch)[]) {
    if (typeof patch[field] !== 'string' || !FINGERPRINT.test(patch[field])) {
      throw new CarveReversiblePatchError(`/${field}`, 'invalid-patch')
    }
  }
  for (const field of ['forward', 'inverse'] satisfies (keyof ReversibleTreePatch)[]) {
    if (!Array.isArray(patch[field])) throw new CarveReversiblePatchError(`/${field}`, 'invalid-patch')
    validOperations(field, patch[field])
  }
}

/** Replay only after the input digest matches; check the result before returning it. */
export function applyReversibleTreePatch(tree: DocumentNode, patch: ReversibleTreePatch,
  direction: PatchDirection, options?: { extensions?: readonly ExtensionDefinition[] }): DocumentNode {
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
      const path = error.reason === 'invalid-result' ? `/result${error.path}` : `/${direction}${error.path}`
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
  return semanticTreeChanges(before, after)
}
