/**
 * A mark the input does not contain, so text built from it can never be authored text (carve#7764): `base` itself, else
 * `base-x` and the first number of the shortest width that no `base-x` digit run in the input starts with. One pass;
 * the mark stays short whatever the input spells, since every placeholder repeats it.
 */
export function unusedMark(input: string, base: string): string {
  if (!input.includes(base)) return base
  const head = `${base}-x`
  const runs = new Set<string>()
  for (let at = input.indexOf(head); at !== -1; at = input.indexOf(head, at + 1)) {
    const start = at + head.length
    let end = start
    while (end < input.length && end - start < 20 && input.charCodeAt(end) >= 0x30 && input.charCodeAt(end) <= 0x39) end++
    runs.add(input.slice(start, end))
  }
  // More numbers of this width than distinct runs, so one is free; each run blocks at most one.
  let width = 1
  while (9 * 10 ** (width - 1) <= runs.size) width++
  const blocked = new Set([...runs].filter(run => run.length >= width).map(run => run.slice(0, width)))
  let number = 10 ** (width - 1)
  while (blocked.has(String(number))) number++
  return `${head}${number}`
}
