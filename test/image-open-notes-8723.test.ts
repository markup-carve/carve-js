// carve#8723: images over several lines form behind any number of notes that never close (C2-I-074, C2-I-089).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readsPerCharacter } from './support/reads.ts'

const TEXT_NOTE = '![a %% ]\nx %% [^\n![b %% [[]](u)\n^[[^`]]`\n'
const OPEN_NOTE = '^[![a %% ]\nx %% [^\n![b %% [[]](u)\n'

function images(source: string): number {
  return render(source).split('<img').length - 1
}

describe('carve#8723: images over several lines behind notes that never close', () => {
  it.each([1, 15, 35, 60, 100])('forms each image of %i groups', (count) => {
    expect(images(TEXT_NOTE.repeat(count))).toBe(count)
    expect(images(OPEN_NOTE.repeat(count))).toBe(count)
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
    [
      'lines that use up the reads with parts in notes too',
      '![^[ *}/[[]\n![[^x][[ %% ]](u)]*x\n![^[ %% ]\n![[^x][[ %% ]](u)]\n/ ](u)\n'.repeat(34),
    ],
  ])('reads %s like the rule word for word', (_, source) => {
    expect(render(source)).toBe(readLiterally(() => render(source)))
  })

  it('reads the groups a bounded number of times', () => {
    expect(readsPerCharacter(TEXT_NOTE.repeat(800))).toBeLessThan(72)
    expect(readsPerCharacter(OPEN_NOTE.repeat(800))).toBeLessThan(72)
  })
})
