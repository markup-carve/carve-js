/** The lower-case 0.1 semantic extension names whose 0.2 spelling is a span key (C2-X-066). */
export const FORMER_SEMANTIC_NAMES: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'dfn'])

/** The parser's last child ends at the closing bracket, including brackets inside code and links. */
export function semanticNameFormEnd(source: string, start: number, limit: number, name: string, bodyEnd: number,
  includeCitation = false): number | undefined {
  if (!(FORMER_SEMANTIC_NAMES.has(name) || (includeCitation && name === 'cite'))
    || !source.startsWith(`:${name}[`, start)) return undefined
  return bodyEnd < limit && source[bodyEnd] === ']' ? bodyEnd + 1 : undefined
}
