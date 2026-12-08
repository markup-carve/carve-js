import type { ExtensionDefinition, ExtensionRenderer } from '../types.ts'

/**
 * The registrations of standard extensions, spread into the `extensions` and `renderers` options. A document transform
 * travels on its definition (C2-X-053), so a bundle is itself valid render options.
 */
export interface ExtensionBundle {
  readonly extensions: readonly ExtensionDefinition[]
  readonly renderers: Readonly<Record<string, ExtensionRenderer>>
}

/** A bundle of one definition and the renderers given. */
export function bundleOf(definition: ExtensionDefinition, renderers: Readonly<Record<string, ExtensionRenderer>> = {}): ExtensionBundle {
  return { extensions: [definition], renderers }
}

/** Merges bundles into one, in order; two claims of one name fail at registration (C2-X-014). */
export function withExtensions(...bundles: readonly ExtensionBundle[]): ExtensionBundle {
  const extensions: ExtensionDefinition[] = []
  const renderers: Record<string, ExtensionRenderer> = {}
  for (const bundle of bundles) {
    extensions.push(...bundle.extensions)
    Object.assign(renderers, bundle.renderers)
  }
  return { extensions, renderers }
}
