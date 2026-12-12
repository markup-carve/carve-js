import type { Event } from 'micromark-util-types'

/** The 1-based lines of the code blocks in parsed events. */
export function codeBlockLines(events: readonly Event[]): Set<number> {
  const lines = new Set<number>()
  for (const [kind, token] of events) {
    if (kind !== 'exit' || token.type !== 'codeFenced' && token.type !== 'codeIndented') continue
    // An unclosed fence ends at the start of the line behind it.
    const last = token.end.column === 1 ? token.end.line - 1 : token.end.line
    for (let line = token.start.line; line <= last; line++) lines.add(line)
  }
  return lines
}

/** Join micromark's adjacent indented-code tokens after a quote closes into one CommonMark code block. */
export function joinedIndentedCode(source: string, events: readonly Event[], html: string): string {
  const tokens = events.filter(([kind, token]) => kind === 'enter' &&
    (token.type === 'codeFenced' || token.type === 'codeIndented')).map(([, token]) => token)
  const blocks = [...html.matchAll(/<pre><code(?:\s[^>]*)?>[\s\S]*?<\/code><\/pre>/gu)]
  if (blocks.length !== tokens.length || blocks.length < 2) return html
  let output = html.slice(0, blocks[0]!.index)
  let current = blocks[0]![0]
  for (let at = 1; at < blocks.length; at++) {
    const previous = blocks[at - 1]!
    const next = blocks[at]!
    const between = html.slice(previous.index + previous[0].length, next.index)
    const gap = source.slice(tokens[at - 1]!.end.offset, tokens[at]!.start.offset)
    if (tokens[at - 1]!.type === 'codeIndented' && tokens[at]!.type === 'codeIndented' &&
      /^(?:\r\n|\r|\n)*$/u.test(between) && /^(?:(?:\r\n|\r|\n)[ \t]*)+$/u.test(gap)) {
      const body = next[0].slice(next[0].indexOf('>', next[0].indexOf('<code')) + 1)
      const blankLines = Math.max(0, (gap.match(/\r\n|\r|\n/gu)?.length ?? 0) - 1)
      current = current.slice(0, -'</code></pre>'.length) + '\n'.repeat(blankLines) + body
    } else {
      output += current + between
      current = next[0]
    }
  }
  const last = blocks.at(-1)!
  return output + current + html.slice(last.index + last[0].length)
}
