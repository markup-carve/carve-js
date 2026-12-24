// The rules that the AST schema itself holds for `carve.tabs` and `carve.tab` (C2-A-170). The registered definitions add
// the place of a tab (C2-X-046). Free of the core, so an extension entry can import it.
import { type ExtensionDefinition } from './types.ts'

export const tabSchema = (): ExtensionDefinition => ({
  name: 'carve.tab', version: '1', props: {}, children: 'none',
  slots: { title: { kind: 'inline', optional: true }, body: { kind: 'block' } },
})

export const tabsSchema = (): ExtensionDefinition => ({
  name: 'carve.tabs', version: '1', props: {}, children: 'none',
  slots: { tabs: { kind: 'block_extension', name: 'carve.tab', minItems: 1 } },
})

/** The reader's own copies: a caller that customizes a registered definition does not change them. */
export const SCHEMA_EXTENSIONS: ReadonlyMap<string, ExtensionDefinition> = new Map([tabsSchema(), tabSchema()]
  .map((definition) => [definition.name, definition]))
