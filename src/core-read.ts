// A source-only parse for writer comparisons, below the public parse and render API.
import { type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import { buildLayout, createLayoutTrace, type SourceLayout } from './layout.ts'
import { readOptions } from './options.ts'
import { resolve } from './resolve.ts'

/** Read the default core tree without an API import back into the writer. */
export function readCore(source: string, positions = true): DocumentNode {
  const parsed = buildSource(source, positions)
  resolve(parsed.document, readOptions(undefined, 'parse').headingIds, parsed.facts)
  return parsed.document
}

/** Read the default core tree and its authored layout without entering the public API. */
export function readCoreWithLayout(source: string): { tree: DocumentNode, layout: SourceLayout } {
  const trace = createLayoutTrace()
  const parsed = buildSource(source, true, null, trace)
  resolve(parsed.document, readOptions(undefined, 'parse').headingIds, parsed.facts)
  return { tree: parsed.document, layout: buildLayout(source, parsed.document, trace) }
}
