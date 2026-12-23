// C2-I-074: an opener that forms no image with its percent signs as text keeps none, also when it forms one once they are comments.
import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it.each([
  ['![ %% ^[\n![ %% ^[\n]\n]\n](u)', '![\n![\n]\n]\n](u)'],
  ['![ %% ^[\n![ %% ^[\n](u)\n]\n](u)', '![\n<img src="u" alt=" %% ^[\n">\n]\n](u)'],
  ['![[^a][^![[k %% b]]^[]](v)][]![%%', '![[^a][^![[k'],
])('reads the percent signs of %j', (source, html) => {
  expect(render(`${source}\n`)).toBe(`<p>${html}</p>`)
})
