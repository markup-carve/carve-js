/** Stable categories for a tree reader refusal. */
export type TreeErrorCode = 'tree-schema' | 'tree-root' | 'tree-root-field' | 'tree-unknown-field'
  | 'tree-node-type' | 'tree-unknown-node-type' | 'tree-misplaced-node-type' | 'tree-envelope'
  | 'tree-version' | 'tree-extension' | 'tree-depth' | 'json-syntax' | 'json-number'
  | 'render-origin' | 'migration-input'

/** A tree that a reader refuses. `path` is an RFC 6901 pointer to the node or the field. */
export class CarveTreeError extends Error {
  path: string
  reason: string
  code: TreeErrorCode

  constructor(path: string, reason: string, code: TreeErrorCode = 'tree-schema') {
    super(`${path === '' ? '/' : path}: ${reason}`)
    this.name = 'CarveTreeError'
    this.path = path
    this.reason = reason
    this.code = code
  }
}
