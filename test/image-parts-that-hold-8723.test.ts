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
