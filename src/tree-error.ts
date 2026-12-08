import { CarveError } from './error.ts'

/** Why a tree reader refuses (C2-A-188); the message carries the detail. */
export type TreeErrorReason = 'tree-schema' | 'tree-root' | 'tree-root-field' | 'tree-unknown-field'
  | 'tree-node-type' | 'tree-unknown-node-type' | 'tree-misplaced-node-type' | 'tree-envelope'
  | 'tree-version' | 'tree-extension' | 'tree-depth' | 'json-syntax' | 'json-number'
  | 'render-origin' | 'migration-input'

const DETAILS = new WeakMap<CarveTreeError, string>()

/** The prose of a refusal without its path, for an error that re-reports it at another path. */
export function treeErrorDetail(error: CarveTreeError): string {
  return DETAILS.get(error)!
}

/** A tree that a reader refuses. `path` is an RFC 6901 pointer to the node or the field. */
export class CarveTreeError extends CarveError {
  override readonly name = 'CarveTreeError'
  readonly path: string
  readonly reason: TreeErrorReason

  constructor(path: string, reason: TreeErrorReason, detail: string) {
    super(`${path === '' ? '/' : path}: ${detail}`)
    this.path = path
    this.reason = reason
    DETAILS.set(this, detail)
  }
}
