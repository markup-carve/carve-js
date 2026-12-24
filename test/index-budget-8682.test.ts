// C2-X-052: the budget of the index counts what the writer writes of an entry (carve#8682).
import { expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/index.ts'

const VALUE = 'a'.repeat(12_000)

function indexes(entry: string): { bytes: number, links: number } {
  const { extensions, renderers } = index()
  const { html } = renderWithDiagnostics(`${entry}\n\n${'::: index\n:::\n\n'.repeat(200)}`, { extensions, renderers })
  return { bytes: html.length, links: html.split('href="#idx-').length - 1 }
}

it('counts a language in each spelling', () => {
  const short = indexes(`:index[[a]{:${VALUE}}]`)
  expect(short).toEqual(indexes(`:index[[a]{lang=${VALUE}}]`))
  expect(short.bytes).toBeLessThan(1_100_000)
  expect(short.links).toBeGreaterThan(0)
})

it('does not count a pair that is not written', () => {
  const { bytes, links } = indexes(`:index[[a](/u){href=${VALUE}}]`)
  expect(links).toBe(200)
  expect(bytes).toBeLessThan(100_000)
})

it.each([
  ['a link', '[a](/@)'], ['an image', '![a](/@)'], ['a title', '[a](/u "@")'], ['an image title', '![a](/u "@")'],
  ['an autolink', '<https://e.x/@>'], ['a destination of a definition', '[a][r]'], ['a title of a definition', '[a][t]'],
  ['an attribute of a definition', '[a][d]'], ['an unresolved cross-reference', '</#@>'], ['an unresolved reference', '[a][@]'],
  ['an unresolved reference inside link text', '[a [b][@]](/u)'], ['the id of a definition', '[a][i]'],
  ['a denied value of an unresolved reference', '[a][missing]{title=javascript:@}'],
])('counts the destination or title of %s (carve#8721)', (_name, term) => {
  const definitions = `\n\n[r]: /${VALUE}\n\n[t]: /u "${VALUE}"\n\n[d]: /u {title=${VALUE}}\n\n[i]: /u {#${VALUE}}`
  const { bytes, links } = indexes(`:index[${term.replace('@', VALUE)}]${definitions}`)
  expect(bytes).toBeGreaterThan(900_000)
  expect(bytes).toBeLessThan(1_100_000)
  expect(links).toBeLessThan(200)
})

it('does not count a pair that a title replaces, a link inside link text or a denied destination', () => {
  expect(indexes(`:index[[a](/u "t"){title=${VALUE}}]`).links).toBe(200)
  expect(indexes(`:index[[a [b](/${VALUE})](/u)]`).links).toBe(200)
  expect(indexes(`:index[[a](javascript:${VALUE})]`).links).toBe(200)
})

it('counts once what a reference and its definition both carry, and the label of a collapsed reference', () => {
  const shared = indexes(`:index[[a][k]{.${VALUE}}]\n\n[k]: /u {.${VALUE}}`)
  expect(shared.bytes).toBeGreaterThan(900_000)
  expect(indexes(`:index[[${VALUE}][]]`).bytes).toBeGreaterThan(900_000)
})
