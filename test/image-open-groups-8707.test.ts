// carve#8707: an image reads the same behind any number of groups of lines that each leave an image opener open (C2-I-074).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readsPerCharacter } from './support/reads.ts'

const GROUP = '![ %% ]\nx [k][ %%\ny []\n'
const TAIL = 'x ![a %% [\ny %% ](u)\n'

describe('carve#8707: an image behind groups that leave an opener open', () => {
  it.each([75, 100, 150, 300])('forms the image behind %i groups', (count) => {
    const html = render(`${GROUP.repeat(count)}${TAIL}`)
    expect(html).toBe(`<p>${'![\nx [k][\ny []\n'.repeat(count)}x <img src="u" alt="a %% [\ny %% "></p>`)
  })

  it.each([
    ['![ %% ]\nx [k][ %%\ny ]\n', 160],
    ['![ z\n![ %% ]\nx [k][ %%\ny []\n', 110],
    ['![ %% ]\n![ z\nx [k][ %%\ny []\n', 160],
  ])('reads %j like the rule word for word', (group, count) => {
    const source = `${group.repeat(count)}${TAIL}`
    expect(render(source)).toBe(readLiterally(() => render(source)))
  })

  it('reads the groups a bounded number of times', () => {
    expect(readsPerCharacter(`${GROUP.repeat(2000)}${TAIL}`)).toBeLessThan(16)
  })
})
