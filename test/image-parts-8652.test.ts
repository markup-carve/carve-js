// C2-I-074: how a `%%` behind an image opener reads does not depend on the number of lines in front of it. The bound on
// the reads counts per part of the content, up to where no opener is open (carve#8652).
import { describe, expect, it } from 'vitest'
import { acquireInlineState, releaseInlineState, render } from '../src/index.ts'
import { scanTokens } from '../src/inline-scan.ts'
import { readLiterally } from './support/literal-percent.ts'

const FRONT = 'x ![ %% ]\ny ]\n'

/** How often the scan reads each character of `source`, a content with one line per line of the source. */
function readsPerCharacter(source: string): number {
  const spans: number[] = []
  for (let start = 0; start < source.length;) {
    const end = source.indexOf('\n', start)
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

describe('images behind many comment lines', () => {
  it.each([
    ['x ![a %% [\ny %% ](u)', 'x <img src="u" alt="a %% [\ny %% ">'],
    ['x ![a %% ]\ny ![b %% ]\n](u)', 'x <img src="u" alt="a %% ]\ny ![b %% ]\n">'],
  ])('reads %j the same behind any number of them', (tail, html) => {
    for (const count of [0, 6, 36, 48, 300, 3000]) {
      expect(render(`${FRONT.repeat(count)}${tail}\n`)).toBe(`<p>${'x ![\ny ]\n'.repeat(count)}${html}</p>`)
    }
  })

  it.each([
    'x [a ![ %% ]\ny ]\n',
    '^[a ![b %% [^c] ]\n]\n]\n',
    '![ %% ` ]\ny ]\n',
    '![ %% {* ]\n]{a="\n',
    ':n[ ![ %% ]\n] *a\n',
    '![x][k %% ]\n]\n',
  ])('reads as the rule applied word for word does behind many of %j', (line) => {
    const source = `${line.repeat(40)}x ![a %% ]\ny ![b %% ]\n](u)\n`
    expect(render(source)).toBe(readLiterally(() => render(source)))
  })

  it.each(['![ %%]\n%%]\n][![ %%]()\n', '``![ %%`\n][![ %%`\n][ %%`][[]\n'])('keeps the comment that cut a label at the end of a part: %j', (source) => {
    expect(render(source)).toBe(readLiterally(() => render(source)))
  })

  it.each([FRONT, 'x ![a %% ]\ny ![b %% ]\n](u)\n', '^[a ![ %% ] [^b]\n]\n]\n', '![ %% ` ]\ny ]\n'])('reads %j a bounded number of times', (line) => {
    expect(readsPerCharacter(line.repeat(8000))).toBeLessThan(6)
  })

  // Each opener looks to the end of the content for its closer, and its comment then ends the part near.
  it.each(['](u)a![ %% a %%![ %%\n', '][x]![^[*[^b] %%![\n%%\n%%](u)[^][^]\n'])('bounds the reads to the end of the content for %j', (line) => {
    const [small, large] = [readsPerCharacter(line.repeat(500)), readsPerCharacter(line.repeat(4000))]
    expect(large).toBeLessThan(small * 1.5)
  })
})
