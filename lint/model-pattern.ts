import type { RuleId } from './catalog.ts'
export type { RuleId }

const ANY = '[\\s\\S]'

const RULE_SPACES: ReadonlyMap<RuleId, string> = new Map([
  ['block-marker-as-text', ' \\t'],
  ['glob-shaped-strong', ' \\t\\n\\u00a0'],
  ['unclosed-inline-emphasis', ' \\t\\n\\u00a0'],
])

/** C2-B-010 and C2-W-142. A wildcard stops at LF. JavaScript also stops at CR, U+2028 and U+2029. */
export function modelPattern(source: string, rule?: RuleId): string {
  // C2-B-165, C2-W-139: ECMAScript whitespace includes an interior byte order mark.
  // Block syntax uses horizontal space. Inline neighbor tests also admit a line break and NBSP.
  const spaces = rule === undefined ? undefined : RULE_SPACES.get(rule)
  let inClass = false
  let result = ''
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!
    // The class of every character stays whole.
    if (source.startsWith(ANY, i)) {
      result += ANY
      i += ANY.length - 1
      continue
    }
    if (char === '\\') {
      result += escapePattern(source.slice(i, i + 2), spaces, inClass)
      i++
      continue
    }
    if (char === '[') inClass = true
    if (char === ']') inClass = false
    result += char === '.' && !inClass ? '[^\\n]' : char
  }
  return result
}

/** Keep an enclosing character class intact when replacing the catalog whitespace escape. */
function escapePattern(pair: string, spaces: string | undefined, inClass: boolean): string {
  if (spaces === undefined) return pair
  if (pair === '\\s') return inClass ? spaces : `[${spaces}]`
  if (pair === '\\S' && !inClass) return `[^${spaces}]`
  return pair
}
