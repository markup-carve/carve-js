/** The lower-case 0.1 semantic extension names whose 0.2 spelling is a span key (C2-X-066). */
export const FORMER_SEMANTIC_NAMES: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'dfn'])

/** End of the bracketed source form, before any attributes attached to the extension. */
export function semanticNameFormEnd(source: string, start: number, limit: number, name: string,
  includeCitation = false): number | undefined {
  if (!(FORMER_SEMANTIC_NAMES.has(name) || (includeCitation && name === 'cite'))
    || !source.startsWith(`:${name}[`, start)) return undefined
  let depth = 1
  for (let at = start + name.length + 2; at < limit; at++) {
    if (source[at] === '\\') { at++; continue }
    if (source[at] === '[') depth++
    else if (source[at] === ']' && --depth === 0) return at + 1
  }
  return undefined
}
