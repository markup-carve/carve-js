import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps the outer reference around an unresolved inner reference (carve#7237)', () => {
  const input = '[[a][] y][k]\n\n[k]: outer\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(input)
  expect(render(result.source)).toBe('<p><a href="outer">[a][] y</a></p>')
})

it('keeps both resolved link nodes inside a referenced outer link (carve#7237)', () => {
  const input = '[a [b](u\nv) c][]\n\n[a b c]: x\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('[a [b](uv) c](x)\n')
  expect(render(result.source)).toBe('<p><a href="x">a b c</a></p>')
  expect(result.diagnostics).toEqual([])
})

it('uses a full outer reference when collapsed native text would name a different key (carve#7237)', () => {
  const input = '[[a][missing] y][]\n\n[a y]: outer\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe('[[a][missing] y][a y]\n\n[a y]: outer\n')
  expect(render(result.source)).toBe('<p><a href="outer">[a][missing] y</a></p>')
})

it.each([
  ['inline destination', '[[a][] y](outer)', '[[a][] y](outer)\n'],
  ['list container', '- [[a][] y][k]\n\n[k]: outer', '- [[a][] y][k]\n\n[k]: outer\n'],
  ['quote container', '> [[a][] y][k]\n\n[k]: outer', '> [[a][] y][k]\n\n[k]: outer\n'],
  ['sibling links', '[[a][] y][k] and [z](u)\n\n[k]: outer', '[[a][] y][k] and [z](u)\n\n[k]: outer\n'],
])('keeps the outer destination in a %s (carve#7237)', (_name, input, source) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(render(result.source)).toContain('<a href="outer">[a][] y</a>')
})
