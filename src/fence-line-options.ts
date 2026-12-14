/** Line options from common Markdown code fences, mapped to Carve host attributes. */
export interface FenceLineOptions { highlight?: string, lineNumbers: boolean, start?: string }
const HIGHLIGHT = /^\{([1-9][0-9]*(?:-[1-9][0-9]*)?(?:,[1-9][0-9]*(?:-[1-9][0-9]*)?)*)\}$/u
const START = /^(?:showLineNumbers(?:=|\{)|:line-numbers=)([1-9][0-9]*)(\})?$/u
function validHighlight(value: string): boolean {
  return value.split(',').every(item => {
    const [first, last] = item.split('-')
    const start = first ?? ''
    return last === undefined || start.length < last.length || start.length === last.length && start <= last
  })
}

export function fenceLineOptions(words: string): FenceLineOptions | null {
  const tokens = words.trim().split(/[ \t]+/u)
  if (tokens.length === 0 || tokens[0] === '') return null
  const options: FenceLineOptions = { lineNumbers: false }
  for (const token of tokens) {
    const highlight = HIGHLIGHT.exec(token)
    const range = highlight?.[1]
    if (range !== undefined && options.highlight === undefined && validHighlight(range)) {
      options.highlight = range
      continue
    }
    if (token === 'showLineNumbers' || token === ':line-numbers') {
      if (options.lineNumbers) return null
      options.lineNumbers = true
      continue
    }
    const start = START.exec(token)
    if (start === null || options.lineNumbers || (token.includes('{') !== (start[2] === '}'))) return null
    options.lineNumbers = true
    options.start = start[1] ?? ''
  }
  return options
}
export function fenceLineAttributeParts(options: FenceLineOptions, existing: ReadonlySet<string> = new Set()): string[] {
  const parts: string[] = []
  if (options.lineNumbers && !existing.has('class:line-numbers')) parts.push('.line-numbers')
  if (options.highlight !== undefined && !existing.has('data-highlight')) parts.push(`data-highlight=${options.highlight}`)
  if (options.start !== undefined && !existing.has('data-line-start')) parts.push(`data-line-start=${options.start}`)
  return parts
}
