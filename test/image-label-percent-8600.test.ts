// C2-I-074 with C2-I-089: a `%%` that is alt text cuts no label in any pass that settles the notes (carve#8600, carve-js#6790).
import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it.each([
  // With other text for each `%%` only the second line holds an image, so the first `%%` is a comment.
  ['^[![^[^][^][[^][^ %%]\n![[^] %%](u)', '^[![^[^][^][[^][^\n<img src="u" alt="[^] %%">'],
  ['^[![[^][^ %% ][^](v)](u)', '^[<img src="u" alt="[^][^ %% ][^](v)">'],
  ['^[![[^][![  %% a]](u)', '^[<img src="u" alt="[^][![  %% a]">'],
  ['x^[![^[[^][^] %%]\n![[k %%][^](v)](u)', 'x^[<img src="u" alt="^[[^][^] %%]\n![[k %%][^](v)">'],
  // With other text for each `%%` the label of a full reference takes both, so the first is a comment (carve#8616).
  ['^[[![ %%[^](u)[[^]][![ %%](v)]', '^[[!['],
  // A `%%` that every pass kept as text needs no restart, which leaves it for the one on the second line.
  ['^[![![[^] %%[^]](v)\n^[[[^] %%](u)', '^[![<img src="v" alt="[^] %%[^]">\n^[[[^]'],
  // The first pass cuts the label and keeps the same `%%` in the inner image.
  ['^[![[^][![ %%](v)](u)', '^[<img src="u" alt="[^][![ %%](v)">'],
])('reads the percent signs of %j', (source, html) => {
  expect(render(`${source}\n`)).toBe(`<p>${html}</p>`)
})

it('reads the percent signs of a label in front of an image as a comment', () => {
  const html = render(`^[[^x]] ${'[^![ %%](u)\n'.repeat(50)}![a [^ %% ]](v)\n`)
  expect(html.split('[^![\n')).toHaveLength(51)
  expect(html).toContain('<img src="v" alt="a [^ %% ]">')
})

it('forms no image where a label takes the percent signs behind its opener', () => {
  expect(render('^[![^[][[^![ %%[[]]](v)\n')).not.toContain('<img')
})
