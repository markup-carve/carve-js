import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const cases = [
  ['# [][]', '= [][]\n', 'An unresolved Djot reference loses its link element.'],
  ['# ![][]', '= ![][]\n', 'An unresolved Djot image reference loses its image element.'],
  ['# ![x][ ]', '= ![x][ ]\n', 'An unresolved Djot image reference loses its image element.'],
] as const

it.each(cases)('keeps literal heading text in %j (carve#7304)', (input, source, message) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toMatchObject([{ code: 'structure-unspellable', severity: 'warning',
    channel: 'render-loss', foreignType: 'djot', message }])
  expect(render(result.source)).toContain('<h1>')
})

it.each([
  ['## [][]', '== [][]\n'],
  ['> # [][]', '> = [][]\n'],
  ['::: note\n# ![][]\n:::', '{.note}\n:::\n= ![][]\n:::\n'],
  ['# before [][] after\n\n- sibling', '= before [][] after\n\n- sibling\n'],
])('keeps empty references in other heading contexts: %j', (input, expected) => {
  expect(importDocument(input, { from: 'djot' }).source).toBe(expected)
})
