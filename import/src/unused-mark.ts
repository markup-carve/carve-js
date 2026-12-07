/**
 * A mark the input does not contain, so text built from it can never be authored text (carve#7764): `base` itself, else
 * `base-x` followed by more digits than any `base-x` digit run in the input holds. One pass over the input.
 */
export function unusedMark(input: string, base: string): string {
  if (!input.includes(base)) return base
  const head = `${base}-x`
  let longest = 0
  for (let at = input.indexOf(head); at !== -1; at = input.indexOf(head, at + 1)) {
    let end = at + head.length
    while (end < input.length && input.charCodeAt(end) >= 0x30 && input.charCodeAt(end) <= 0x39) end++
    longest = Math.max(longest, end - at - head.length)
  }
  return `${head}1${'0'.repeat(longest)}`
}
