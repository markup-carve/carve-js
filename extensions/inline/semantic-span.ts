import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'

/** Semantic keys from inside out; `q` wraps the existing elements (C2-X-066). */
const KEYS: readonly (readonly [string, string | null])[] = [
  ['abbr', 'title'], ['time', 'datetime'], ['samp', null], ['var', null], ['kbd', null], ['cite', null], ['dfn', 'title'], ['q', null],
]

/** Span keys `samp`, `var`, `cite`, `dfn` and `q` for render and lint (C2-X-066). */
export function semanticSpan(): ExtensionBundle {
  return { extensions: [{ name: 'carve.semanticSpan', version: '1', props: {}, slots: {}, semanticKeys: KEYS }], renderers: {} }
}
