// The nodes that the source of an inline extension gives where it stands in ordinary text. A module of its own, since the
// parser depends on the modules that expand snippets.
import type { Inline } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import type { SourceScope } from './source-scope.ts'

export type ReadInline = (source: string, scope: SourceScope) => readonly Inline[]

export const readInline: ReadInline = (source, scope) => {
  const { children } = buildSource(source, false, scope.abbreviations, null, false, scope.linkKeys).document
  return children.length === 1 && children[0]?.type === 'paragraph' ? children[0].children : []
}
