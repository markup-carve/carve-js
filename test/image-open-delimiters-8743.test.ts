// carve#8743: past the depth limit of 200 the lines read as text, and the images behind it still form (C2-I-118, C2-I-074).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readsPerCharacter } from './support/reads.ts'

const GROUP = '![^[ %% ]\n![[^x][[ %% ]](u)]*x\n'
const TAIL = '![a %% b](v)\n'

describe('carve#8743: images behind lines that leave an image and a delimiter open', () => {
  it.each([[90, 91], [135, 136], [160, 161], [180, 181], [250, 200]])('%i groups hold %i images', (count, images) => {
    expect(render(GROUP.repeat(count) + TAIL).split('<img')).toHaveLength(images + 1)
  })

  it.each([GROUP, '![^[  %% ]%% ]\n![[^x][[ %% ]](u)]*x\n\\\n', '![^[ %% ]\n![[^x][[ %% ]](u)]\n'])(
    'reads %j like the rule word for word', (group) => {
      const source = group.repeat(38) + TAIL
      expect(render(source)).toBe(readLiterally(() => render(source)))
    },
  )

  it('reads the groups a bounded number of times', () => {
    expect(readsPerCharacter(GROUP.repeat(1000) + TAIL)).toBeLessThan(32)
  })
})
