import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const losses = (input: string) => importDocument(input, { from: 'bbcode' }).diagnostics

it('reports one mapped loss for each outer block flattened inside an inline tag (carve#7833)', () => {
  expect(losses('[b][quote][list][*]x[/list][/quote][hr][/b]').map(entry => [entry.code, entry.range])).toEqual([
    ['import-element-mapped', { startOffset: 3, endOffset: 10 }],
    ['import-element-mapped', { startOffset: 35, endOffset: 39 }],
  ])
  expect(losses('[table][tr][td][quote]x[/quote][/td][/tr][/table]').map(entry => entry.code))
    .not.toContain('import-element-mapped')
})

it('keeps BBCode byte ranges through non-ASCII text and folded line endings', () => {
  expect(losses('[b]é[code]x[/code][/b]')[0]?.range).toEqual({ startOffset: 5, endOffset: 11 })
  expect(losses('[b]\r\n[quote]q[/quote][/b]')[0]?.range).toEqual({ startOffset: 5, endOffset: 12 })
})

it('refuses the mapped loss in strict mode unless it is allowed', () => {
  const input = '[b][code]x[/code][/b]'
  expect(() => importDocument(input, { from: 'bbcode', strictLosses: true })).toThrow()
  expect(importDocument(input, { from: 'bbcode', strictLosses: true,
    allowLosses: ['import-element-mapped'] }).source).toBe('*x*\n')
})
