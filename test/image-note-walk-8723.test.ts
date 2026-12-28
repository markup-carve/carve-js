// carve#8723: images over several lines form past the depth limit too, where the closing bracket of a note moves further out
// with each percent sign that is settled (C2-I-074, C2-I-089, C2-I-118).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readsPerCharacter } from './support/reads.ts'

const TEXT_NOTE = '![a %% ]\nx %% [^\n![b %% [[]](u)\n^[[^`]]`\n'
const OPEN_NOTE = '^[![a %% ]\nx %% [^\n![b %% [[]](u)\n'
const OPEN_IMAGES = '![^[ %% ]\n![[^x][[ %% ]](u)]\n'

function images(source: string): number {
  return render(source).split('<img').length - 1
}

// The counts of the rule read word for word, which takes too long to run here.
describe('carve#8723: images past the depth limit', () => {
  it.each([209, 210, 250, 800])('forms the images of %i groups with text notes', (count) => {
    expect(images(TEXT_NOTE.repeat(count))).toBe(199)
  })

  it.each([208, 209, 250, 800])('forms the images of %i groups with open notes', (count) => {
    expect(images(OPEN_NOTE.repeat(count))).toBe(198)
  })

  it.each([221, 300])('forms the images of %i groups with open images', (count) => {
    expect(images(OPEN_IMAGES.repeat(count))).toBe(197)
  })

  // A part of 401 groups ends near its start after percent signs were settled up to the end of the content.
  it('counts what was settled far behind a part for it', () => {
    expect(readsPerCharacter(TEXT_NOTE.repeat(401))).toBeLessThan(100)
  })

  it('reads twice as many groups about as often', () => {
    for (const group of [TEXT_NOTE, OPEN_NOTE, OPEN_IMAGES]) {
      expect(readsPerCharacter(group.repeat(800))).toBeLessThan(1.4 * readsPerCharacter(group.repeat(400)))
    }
  })
})
