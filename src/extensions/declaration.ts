import type { ExtensionDeclaration } from '../ast.ts'
import type { ExtensionDefinition } from './types.ts'

/** C2-A-017: the declaration that a parse gives the extension `name` of a document, by its `definition`. */
export function declarationOf(name: string, version: string, definition: ExtensionDefinition | undefined): ExtensionDeclaration {
  return { name, version, required: false, slots: Object.keys(definition?.slots ?? {}) }
}
