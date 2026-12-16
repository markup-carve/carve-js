/** C2-B-010 and C2-W-142. A wildcard stops at LF. JavaScript also stops at CR, U+2028 and U+2029. */
export function modelPattern(source: string): string {
  let inClass = false
  let result = ''
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!
    if (char === '\\') {
      result += source.slice(i, i + 2)
      i++
      continue
    }
    if (char === '[') inClass = true
    if (char === ']') inClass = false
    result += char === '.' && !inClass ? '[^\\n]' : char
  }
  return result
}
