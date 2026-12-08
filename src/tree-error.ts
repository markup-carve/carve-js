import { CarveError } from './error.ts'

/** Why a tree reader refuses (C2-A-188, C2-T-080): the codes of `CarveTreeError` in `data/errors.json`. */
export type TreeErrorReason = 'invalid-annotations' | 'invalid-envelope' | 'invalid-extension' | 'invalid-value'
  | 'json-number' | 'json-syntax' | 'misplaced-node' | 'not-a-tree' | 'reader-check' | 'too-deep' | 'unknown-field'
  | 'unknown-node-type' | 'unknown-required-extension' | 'unsupported-version'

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
