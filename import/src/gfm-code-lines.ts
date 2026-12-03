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
