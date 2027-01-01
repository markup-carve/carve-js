// carve#8723: images over several lines form behind any number of notes that never close (C2-I-074, C2-I-089).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'
import { readsPerCharacter } from './support/reads.ts'
import { readInNotes } from './support/second-reading.ts'

const TEXT_NOTE = '![a %% ]\nx %% [^\n![b %% [[]](u)\n^[[^`]]`\n'
const OPEN_DELIMITERS = '![^[ %% ]\n![[^x][[ %% ]](u)]*x\n'
const MANY_PASSES = '![^[ *}/[[]\n![[^x][[ %% ]](u)]*x\n![^[ %% ]\n![[^x][[ %% ]](u)]\n/ ](u)\n'
const OPEN_NOTE = '^[![a %% ]\nx %% [^\n![b %% [[]](u)\n'

// So many comments that the exact reads of the content as one part are used up.
const OPENERS = 'x ![ %% ]\ny ]\n'.repeat(90)

function images(source: string): number {
  return render(source).split('<img').length - 1
}

describe('carve#8723: images over several lines behind notes that never close', () => {
  it.each([1, 15, 35, 60, 100, 198])('forms each image of %i groups', (count) => {
    expect(images(TEXT_NOTE.repeat(count))).toBe(count)
    expect(images(OPEN_NOTE.repeat(count))).toBe(count)
  })

  it.each([[90, 91], [180, 181], [250, 200]])('forms the images of %i groups of open delimiters', (count, formed) => {
    expect(images(`${OPEN_DELIMITERS.repeat(count)}![a %% b](v)\n`)).toBe(formed)
  })

  it('forms each image of 34 groups whose notes take more passes than the scan has', () => {
    expect(images(MANY_PASSES.repeat(34))).toBe(34)
  })

  it('writes one group as before', () => {
    expect(render(OPEN_NOTE)).toBe('<p>^[<img src="u" alt="a %% ]\nx %% [^\n![b %% [[]"></p>')
  })

  it.each([
    ['text notes', TEXT_NOTE.repeat(35)],
    ['open notes', OPEN_NOTE.repeat(35)],
    ['open notes that a bracket at the end closes', `${OPEN_NOTE.repeat(15)}]\n`],
    ['open notes in front of open delimiters', `${OPEN_NOTE.repeat(21)}](u)\n${'![^[ %% ]\n![[^x][[ %% ]](u)]*x\n'.repeat(9)}`],
    [
      'an image around one that the end of a part leaves open',
      `${'x ![ %% ]\ny ]\n'.repeat(40)}^[^[x](\`) ] ![ %% ]\n![b %% ]\nx z\`\nx\n](v)\n`,
    ],
    ['a note that a bracket closes which closed nothing before', `${'x ![ %% ]\ny ]\n'.repeat(40)}^[![[^] %%]\n[^![[ %%]](u)\n`],
    ['text notes with an image behind them', `${`${TEXT_NOTE}\\\n`.repeat(20)}x ![a %% [\ny %% ](u)\n`],
    ['a note opener that a code span hides from the first pass', `${'x ![ %% ]\ny ]\n'.repeat(40)}x ^[[^\`]]\`^[\`[^![[]^[[^] %%][^]](u)`],
    ['a note that a comment behind it closes', `${'x ![ %% ]\ny ]\n'.repeat(40)}x ![^[ %% ]\ny %% [[\nz %% ]](u)`],
    ['a comment that the part in front of it meets first', `${OPENERS}^[[^][![^[ %%\n[[^]]][[ %%]]]()`],
    ['a first pass that reads on over a comment', `${OPENERS}^[^[](\`)]*[*\`[*)\n[[^\`^[![ %%]\n[[]]()`],
    ['a comment that only one pass of a read meets', `${OPENERS}^[[^\`]]\`[^\`]\`]]![ %%[\n\`]]`],
    ['a comment behind an opener that never forms an image', `${OPENERS}^[![^[[^\`] %%]]]\`\n![[[ %%]]()]]`],
    ['a note that a code span hides in front of others', `${OPENERS}^[^[](\`)]^[^[[[[[^\`]]\`[\`]]]^[[^\`]]\`[^\`]]\`]]`],
    ['a closer that takes a label only where it closes no note', `${'^[[![a %% ]]\nx %% [^\n![b %% []](u)\n'.repeat(28)}[^x]][[^x]a][`],
    ['notes with long code spans in front of openers', `${'^[^[x](\`) ] ![ %% ]\n'.repeat(40)}${TEXT_NOTE.repeat(3)}]\n`],
  ])('reads %s like the rule word for word', (_, source) => {
    expect(render(source)).toBe(readLiterally(() => render(source)))
  })

  it('takes back what parts settled behind a percent sign that they did not meet', () => {
    const source = '![^[[^[][[``]] %%[[\n``] %%]()'
    expect(readInNotes(() => render(source))).toBe(readLiterally(() => render(source)))
  })

  it('reads the groups a bounded number of times', () => {
    for (const group of [TEXT_NOTE, OPEN_NOTE, OPEN_DELIMITERS]) {
      expect(readsPerCharacter(group.repeat(190))).toBeLessThan(90)
      expect(readsPerCharacter(group.repeat(1600))).toBeLessThan(200)
    }
  })

  it('reads notes on their own in linear time', () => {
    const notes = '[b/*]*^['
    const small = notes.repeat(1500)
    const large = notes.repeat(12_000)
    expect(linearityExcess(() => render(small), () => render(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  })
})
