// How much the inline scan reads: a count of characters, so that a test of its cost does not depend on the machine.
import { acquireInlineState, releaseInlineState } from '../../src/inline-state.ts'
import { scanTokens } from '../../src/inline-scan.ts'

/** How often the scan reads each character of `source`, a content with one line per line of the source. */
export function readsPerCharacter(source: string): number {
  const spans: number[] = []
  for (let start = 0; start < source.length;) {
    const next = source.indexOf('\n', start)
    const end = next < 0 ? source.length : next
    spans.push(start, end)
    start = end + 1
  }
  const state = acquireInlineState()
  try {
    scanTokens(state, source, spans, 0, spans.length, true)
    return state.charactersRead / source.length
  } finally {
    releaseInlineState(state)
  }
}
