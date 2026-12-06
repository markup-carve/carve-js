// A source-only parse for writer comparisons, below the public parse and render API.
import { type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import { readOptions } from './options.ts'
import { resolve } from './resolve.ts'

/** Read the default core tree without an API import back into the writer. */
export function readCore(source: string, positions = true): DocumentNode {
  const parsed = buildSource(source, positions)
  resolve(parsed.document, readOptions(undefined, 'parse').headingIds, parsed.facts)
  return parsed.document
}
