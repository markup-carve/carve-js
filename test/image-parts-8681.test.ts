// C2-I-074: an image reads the same however many comment lines stand in the paragraph (carve#8681, carve#8672).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readsPerCharacter } from './support/reads.ts'

const PAIR = 'x ![ %% ]\ny ]\n'
const images = (html: string): number => html.match(/<img /g)?.length ?? 0

describe('images in a paragraph of many comment lines', () => {
  it.each([10, 49, 1000])('keeps an image open over %i pairs of them', (count) => {
    const line = 'x ![ %% ]![y ]\n'
    const tail = 'x ![a %% ]\ny %% ]\n'
    const html = render(`${PAIR.repeat(40)}${line}${PAIR.repeat(count)}${tail}](u)\n`)
    expect(html).toBe(`<p>${'x ![\ny ]\n'.repeat(40)}x <img src="u" alt=" %% ]![y ]\n${PAIR.repeat(count)}${tail}"></p>`)
  })

  const FORMS = ['![a %% ]\nx %% [^\n![b %% [[]](u)\n', '![a %% ]\nx [k][ %%\n[]![b %% ]](u)\n']

  it.each(FORMS)('forms each image of %j repeated', (lines) => {
    for (const count of [20, 50, 90]) {
      const source = lines.repeat(count)
      expect(render(source)).toBe(readLiterally(() => render(source)))
    }
    expect(images(render(lines.repeat(2000)))).toBe(2000)
  })

  // The careful parts end behind the images, so what they settled is taken back.
  it.each(['', '![ ^[ %% ]\n', '![ ^[ %% ]\n'.repeat(9)])('forms the images in front of openers that stay open, %j between them', (between) => {
    const source = `${FORMS[1]!.repeat(7)}${between}${'![ %% ]\nx %% [^\n'.repeat(40)}${'z'.repeat(2200)}\n`
    expect(images(render(source))).toBe(7)
    expect(readsPerCharacter(source)).toBeLessThan(90)
  })

  it.each(FORMS)('reads %j a bounded number of times', (lines) => {
    expect(readsPerCharacter(lines.repeat(4000))).toBeLessThan(11)
  })
})
