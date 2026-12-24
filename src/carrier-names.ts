// The attribute names the HTML writer never writes: the reserved carriers and the dropped names of C2-H-128.
import { DROPPED_NAMES, DROPPED_PREFIXES } from './render-tables.ts'

// C2-H-115: the reserved names of the carriers; C2-H-116 drops an authored one on every render.
export const CARRIERS: ReadonlySet<string> = new Set([
  'data-marker', 'data-carve-explicit-id', 'data-carve-generated-id', 'data-carve-ref', 'data-carve-ref-collapsed',
  'data-carve-autolink', 'data-carve-footnote-label', 'data-carve-inline-footnote', 'data-carve-raw',
  'data-carve-abbreviations', 'data-carve-frontmatter', 'data-carve-label', 'data-carve-tight', 'data-carve-xref',
  'data-carve-caption-number',
  'data-carve-div', 'data-carve-line-block', 'data-carve-src', 'data-carve-ref-shortcut', 'data-carve-ref-attrs', 'data-carve-source-level',
  'data-carve-snippet', 'data-carve-snippet-mark', 'data-carve-snippet-scope', 'data-carve-snippets', 'data-carve-loose',
])

/** C2-H-161: event handlers and the injection sinks are not written, whatever their value. */
export function isDroppedAttribute(name: string): boolean {
  return DROPPED_NAMES.includes(name) || DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/** Whether the HTML writer always drops this authored attribute name. */
export function isAuthoredAttributeOmitted(name: string): boolean {
  const folded = name.toLowerCase()
  return isDroppedAttribute(folded) || CARRIERS.has(folded)
}
