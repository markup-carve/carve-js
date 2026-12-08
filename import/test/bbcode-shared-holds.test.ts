import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('drops an out-of-range ordered start without refusing the BBCode input', () => {
  const result = importDocument('[list=1000000000][*]a[/list]', { from: 'bbcode' })
  expect(result.tree.children[0]).toMatchObject({ type: 'list', marker: { kind: 'ordered', style: '1' } })
  expect(result.tree.children[0]).not.toHaveProperty('marker.start')
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-attribute-dropped'])
})

it('does not report a nested tag that becomes literal under an unclosed opener', () => {
  const result = importDocument('[b][color=red]x[/color]', { from: 'bbcode' })
  expect(result.tree.children[0]).toMatchObject({ type: 'paragraph', children: [
    { type: 'text', value: '[b][color=red]x[/color]' },
  ] })
  expect(result.diagnostics).toEqual([])
})

it('keeps a closed child loss when its unmatched parent becomes literal', () => {
  const result = importDocument('[quote][i][spoiler=secret]x[/spoiler][/quote]', { from: 'bbcode' })
  expect(result.source).toContain('::: spoiler')
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-attribute-dropped'])
})
