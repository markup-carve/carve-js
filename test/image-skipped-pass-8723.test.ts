// C2-I-074 with C2-I-089: a content that is read in parts keeps what it learned of its notes, and that may save a pass. A
// `%%` that only this pass shows is still settled in its turn, from left to right.
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readInNotes } from './support/second-reading.ts'

const TAIL = '[![^[[^[][[``]] %%[[\n``] %%]()[[\n]]'

function literally(source: string): string {
  return readLiterally(() => render(source))
}

describe('a percent sign that only a pass shows which is not run again', () => {
  it.each([1, 1050])('forms the image behind a long text of %i words and a note with comments', (words) => {
    const source = `${'x '.repeat(words)}^[x ^[a]\n![q %% ]\n${'x %% ]\n'.repeat(30)}]]\n^[[^]\n${TAIL}`
    const html = render(source)
    expect(html.split('<img')).toHaveLength(2)
    expect(html).toBe(literally(source))
  })

  it.each([
    ['a text note in front', `^[[^]\n${TAIL}`],
    ['a closed note in front', `^[]\n${TAIL}`],
    ['a comment settled in front', `![^[ %% ]\n^[[^]\n${TAIL}`],
    ['a part that starts at a percent sign', '![^[[^](u)] %% [``]] %%[[[\n^[]``] %%]()\n![^[[^[][[``]] %%[[\n``] %%]()'],
    ['a percent sign behind an image that holds one', '![^[][^`] %%]]]`\n![[ %%]]()]]'],
    ['a percent sign in front that a part has settled', '![^[\n[][]] %%][[^``] %%]()'],
  ])('reads %s like the rule word for word', (_, source) => {
    expect(readInNotes(() => render(source))).toBe(literally(source))
  })

  it('reads a family of such notes like the rule word for word', () => {
    for (const front of ['', '^[[^]\n', '^[]\n', '[^]\n', '![^[ %% ]\n^[[^]\n', '![^[[^[][[``]] %%[[\n``] %%]()\n']) {
      for (const inner of ['[^[][[``]]', '^[``]^[[``]]', '[^[][][]]', '[^[][[``\n]]', '[^[][[``] %%[[\n]]']) {
        for (const close of ['``] %%]()', '``][\n``] %%]()', '``]\n %%]()', ']] %%]()']) {
          for (const end of ['[[\n]]', '[[()\n]]', '\n']) {
            const source = `${front}[![^[${inner} %%[[\n${close}${end}`
            expect(readInNotes(() => render(source)), source).toBe(literally(source))
          }
        }
      }
    }
  })
})
