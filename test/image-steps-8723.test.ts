// C2-I-074: the cost of settling percent signs grows with the length of a content, also where the number of its images and
// that of its percent signs grow together. Counted in steps, not in time.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startSteps } from './support/steps.ts'

const steps = await startSteps()
const COMMENTS = `^[x ^[a]\n![q %% ]\n${'x %% ]\n'.repeat(30)}`

let read: (source: string) => number
let readInNotes: (read: () => number) => number

beforeAll(async () => {
  ;({ readsPerCharacter: read } = await import('./support/reads.ts'))
  ;({ readInNotes } = await import('./support/second-reading.ts'))
})

afterAll(() => steps.stop())

describe('the steps of a scan with many images and percent signs', () => {
  it.each<[string, (n: number) => string]>([
    ['images that each hold a percent sign, in a note', (n) => `${COMMENTS}${'![a %%](u) '.repeat(n)}]]\n`],
    ['percent signs that a code span hides, and images', (n) => `^[ ![a](u) [^\`] ${'x %% '.repeat(n)}\`${'![a](u)'.repeat(n)}]]x`],
    ['parts of one long line', (n) => `![a](u)${'^[[^`]]`![a %%](u) [^```'.repeat(n)}![ %% \`\n${'\n'.repeat(n)}${'![a](u)'.repeat(n)}[^x]`],
    [
      'labels in front of one percent sign',
      (n) => `^[[^\`]]\`x %% ]\n{${'x %%\n`[^]x %% ]\n'.repeat(n)}${'[^`!['.repeat(n)}${' %% [^][^`'.repeat(n)}`,
    ],
  ])('grow with the length for %s', async (_, source) => {
    const small = source(1000)
    const large = source(4000)
    const one = await steps.count(() => readInNotes(() => read(small)))
    const four = await steps.count(() => readInNotes(() => read(large)))
    expect(four / one).toBeLessThan(5)
  })
})

it('finds the text notes around a place without sorting them again for each new one', async () => {
  const { OffsetSpans } = await import('../src/text-notes.ts')
  const addFromTheBack = (n: number) => (): void => {
    const spans = new OffsetSpans()
    for (let at = n; at > 0; at--) {
      spans.add(at * 4, at * 4 + 2)
      expect(spans.covers(at * 4 + 1)).toBe(true)
      expect(spans.covers(at * 4 + 3)).toBe(false)
    }
  }
  const one = await steps.count(addFromTheBack(500))
  const four = await steps.count(addFromTheBack(2000))
  expect(four / one).toBeLessThan(5)
})
