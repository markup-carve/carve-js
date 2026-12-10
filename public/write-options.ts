import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { type SourceLayout } from '../src/layout.ts'

/** The options of `write`, `writeWithDiagnostics` and the `carve` writer (C2-W-001, C2-W-102). */
export interface WriteOptions {
  /** The extensions whose nodes the writer spells (C2-X-038). */
  extensions?: readonly ExtensionDefinition[]
  /** The sidecar of the tree (C2-L-004), as `parseWithLayout` returns it. */
  layout?: SourceLayout
  /** C2-W-068: pads the cells of each column of a pipe table to one display width. */
  alignTables?: boolean
  /** C2-W-002: reads each written group of blocks back and compares it with the tree. On unless `false`. */
  check?: boolean
}
