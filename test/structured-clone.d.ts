import type { DocumentNode, ReadonlyDocumentNode } from '../src/ast.ts'

// Tests copy read-only snapshot trees into mutable ones; this overload stays out of the shipped types.
declare global {
  function structuredClone(value: ReadonlyDocumentNode): DocumentNode
}
