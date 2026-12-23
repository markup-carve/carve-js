import type { DocumentNode } from './ast.ts'
import { validateTree } from './ast-validate.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { SNIPPET_DEPTH } from './snippet-expand.ts'
import { SNIPPET_BUDGETS } from './snippet-marks.ts'

/** Refuses a render view that is no tree. C2-N-093: snippet copies nest the levels of up to 17 contents in one another. */
export function validateView(view: DocumentNode, extensions: readonly ExtensionDefinition[]): void {
  const contents = SNIPPET_BUDGETS.has(view) ? SNIPPET_DEPTH + 1 : 1
  validateTree(view, undefined, undefined, extensions, undefined, undefined, contents)
}
