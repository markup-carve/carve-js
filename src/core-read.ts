// A source-only parse for writer comparisons, below the public parse and render API.
import { type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import { withTextTypography } from './ast-text.ts'
import { buildLayout, createLayoutTrace, type SourceLayout } from './layout.ts'
import { readOptions } from './options.ts'
import { resolve } from './resolve.ts'

/** Read the default core tree without an API import back into the writer. */
export function readCore(source: string, positions = true): DocumentNode {
  const parsed = buildSource(source, positions)
  const settings = readOptions(undefined, 'parse')
  withTextTypography(settings.smartTypography, settings.quotes,
    () => resolve(parsed.document, settings.headingIds, parsed.facts))
  return parsed.document
}

/** Read the default core tree and its authored layout without entering the public API. */
export function readCoreWithLayout(source: string): { tree: DocumentNode, layout: SourceLayout } {
  const trace = createLayoutTrace()
  const parsed = buildSource(source, true, null, trace)
  const settings = readOptions(undefined, 'parse')
  withTextTypography(settings.smartTypography, settings.quotes,
    () => resolve(parsed.document, settings.headingIds, parsed.facts))
  return { tree: parsed.document, layout: buildLayout(source, parsed.document, trace) }
}
