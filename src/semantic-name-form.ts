import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { append } from './append.ts'

/** The lower-case 0.1 semantic extension names whose 0.2 spelling is a span key (C2-X-066). */
export const FORMER_SEMANTIC_NAMES: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'dfn'])

const SEMANTIC_KEYS: ReadonlySet<string> = new Set(['abbr', 'time', 'kbd', 'samp', 'var', 'cite', 'dfn', 'q'])

export interface AttributeKeyEdit { start: number, end: number, text: string }

/** A blank attribute block has no fields but does not end an attached block chain. */
export function blankAttributeBlockEnd(source: string, start: number): number | undefined {
  if (source[start] !== '{') return undefined
  const end = source.indexOf('}', start + 1)
  return end > start + 1 && /^[ \t]+$/u.test(source.slice(start + 1, end)) ? end + 1 : undefined
}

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
    if (end < 0) {
      const blankEnd = blankAttributeBlockEnd(source, at)
      if (blankEnd === undefined) break
      at = blankEnd
      continue
    }
    append(result, edits)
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
