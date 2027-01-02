// C2-I-074 with C2-I-089: what one part of a content recorded counts for a later read only while that read would show the
// same. The judge is the rule applied word for word.
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readInNotes } from './support/second-reading.ts'

// Behind it the scan takes its second reading, in parts that may end in notes.
const LONG = `${'x '.repeat(1050)}^[x ^[a]\n![q %% ]\n${'x %% ]\n'.repeat(30)}]]\n`

function literally(source: string): string {
  return readLiterally(() => render(source))
}

describe('a reading in parts whose comments change what was recorded', () => {
  it.each([
    ['a later comment that uncovers an earlier one', '^[![[ %%[]\n%%]][`^[[ %%\n] %%]()'],
    ['a later comment that uncovers one behind a label', '^[![[ %%`\n%%]][`^[[ %%\n] %%]()'],
    ['a comment that lets a note of an earlier part close', '^[[^![ %%]\n%%[^]()\n%%[][\n%%[^]'],
    ['a comment that lets a note in front of an image close', '^[![[^![ %%]\n%%[^]()\n%%[][\n%%[^]'],
    ['a note that a comment closes around two others', '^[[^[^![ %%]\n%%[^]()\n%%[][\n%%[^]'],
    ['a code span that holds a percent sign once a note closes', '^[^[^[](`)]![^[`]\n]`^[[^[``] %%``] %%]`]'],
    ['a code span behind a demoted caret', '^[^[^[](`)]![^[`]\n]`^[[^``] %%``] %%]`]'],
    ['a code span behind two notes', '^[^[](`)[[^[`]\n]`^[[^[``] %%``] %%]`]'],
    ['a percent sign that only a walk inside a note shows', '^^[^[](`)]![^]\n^[[^[``] %%``] %%]`]'],
    ['a percent sign that only a skipped pass shows', '^[[^]\n[![^[[^[][[``] %%`[[\n[]] %%[`[\n``] %%]()[[\n]]'],
    ['a percent sign between two that one read would settle', '![^[ %%\n^[[^]\n[![^[[^[][[``]] %%[[\n``] %%]()'],
    ['a part that starts inside a label of the skipped pass', '![^[ %%%%[^] ]\n^[![]\n][[![^[[^[][[``]] %%[[\n``%%[^]] ![%%]()[[\n]]'],
  ])('reads %s like the rule word for word', (_, source) => {
    const long = `${LONG}${source}`
    expect(render(long)).toBe(literally(long))
    // Without an image opener nothing keeps a percent sign, and the word-for-word helper does not apply.
    if (source.includes('![')) expect(readInNotes(() => render(source))).toBe(literally(source))
  })
})

describe('the cost of a reading in parts', () => {
  const images = (source: string) => render(source).split('<img ').length - 1
  const inSpans = (count: number) => 'x %%\n` %%`\n'.repeat(count)

  it.each([0, 4, 10, 12, 14])('settles no percent sign ahead of its turn behind %i code spans', (spans) => {
    expect(images(`${LONG}![^[${inSpans(spans)} %%\n^[[^]\n[![^[[^[][[\`\`]] %%[[\n\`\`] %%]()`)).toBe(1)
  })

  it('settles no percent sign ahead of its turn behind comments that took reads', () => {
    const comments = `${'a'.repeat(2200)}${'x %% ]\n'.repeat(4)}`
    expect(images(`${LONG}![^[${comments} %%\n^[[^]\n[![^[[^[][[\`\`]] %%[[\n\`\`] %%]()`)).toBe(1)
  })

  it('keeps the images in front of many percent signs in code spans', () => {
    const groups = '^[![a %% ]\nx %% [^\n![b %% [[]](u)\n'.repeat(35)
    expect(images(`${groups}^[![${inSpans(10)}${'a'.repeat(2200)}]`)).toBe(35)
  })

  it('takes no reads from an image in front for runs that end early', () => {
    const front = LONG.replace(']]\n', 'x ![a %% [\ny %% ](u)\n]]\n')
    const source = `${front}![^[${'a'.repeat(2200)}${'x %% ]\n'.repeat(4)}${inSpans(4)} %%\n^[]`
    expect(images(source)).toBe(1)
  })

  it('takes any number of notes that are text', () => {
    expect(images(`${LONG}^[${'^[[^[]]'.repeat(130_000)}\n![x %% ]\nx\nx`)).toBe(0)
  }, 60_000)

  it('reads on the side without a copy of the closed notes for each read', () => {
    const source = (count: number) => `${LONG}^[${'^[a] '.repeat(count)}\n![x %% ]\nx\n${'` %%`![a %%](u)\n'.repeat(count)}`
    const time = (count: number) => {
      const text = source(count)
      const from = performance.now()
      render(text)
      return performance.now() - from
    }
    time(1000)
    const fastest = (count: number) => Math.min(time(count), time(count), time(count))
    // A copy for each read makes eight times the length cost about 50 times as much.
    expect(fastest(16_000) / fastest(2000)).toBeLessThan(25)
  }, 60_000)
})
