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
