import { emptyMemo, readAttributeBlock } from './attributes.ts'

/** The lower-case 0.1 semantic extension names whose 0.2 spelling is a span key (C2-X-066). */
export const FORMER_SEMANTIC_NAMES: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'dfn'])

const SEMANTIC_KEYS: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'cite', 'dfn', 'q'])

export interface AttributeKeyEdit { start: number, end: number, text: string }

/** An original attribute with a semantic key name keeps its attribute meaning in another case (C2-H-075). */
export function semanticAttributeKeyEdits(source: string, start: number): AttributeKeyEdit[] {
  if (source[start] !== '{') return []
  const result: AttributeKeyEdit[] = []
  const memo = emptyMemo()
  for (let at = start; source[at] === '{';) {
    const edits: AttributeKeyEdit[] = []
    const end = readAttributeBlock(source, at, source.length, memo, {
      id() {}, className() {}, lang() {},
      key(key, _value, from, keyEnd) {
        if (SEMANTIC_KEYS.has(key) && from !== undefined && keyEnd !== undefined) {
          edits.push({ start: from, end: keyEnd, text: key.toUpperCase() })
        }
      },
    })
    if (end < 0) break
    result.push(...edits)
    at = end
  }
  return result
}

/** The parser's last child ends at the closing bracket, including brackets inside code and links. */
export function semanticNameFormEnd(source: string, start: number, limit: number, name: string, bodyEnd: number,
  includeCitation = false): number | undefined {
  if (!(FORMER_SEMANTIC_NAMES.has(name) || (includeCitation && name === 'cite'))
    || !source.startsWith(`:${name}[`, start)) return undefined
  return bodyEnd < limit && source[bodyEnd] === ']' ? bodyEnd + 1 : undefined
}
