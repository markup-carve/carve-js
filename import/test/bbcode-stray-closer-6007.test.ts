import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps an unmatched BBCode closing tag with adjacent text (C2-T-076)', () => {
  expect(importDocument('no open [/quote] here', { from: 'bbcode' }).source).toBe('no open [\\/quote] here\n')
})

it('keeps stray closers in and outside another tag while keeping matched tags', () => {
  for (const [input, expected] of [
    ['a[/b]z', 'a[\\/b]z\n'],
    ['[b]x[/i]y[/b]', '*x[\\/i]y*\n'],
    ['a[/list]z', 'a[\\/list]z\n'],
    ['[b]x[/b][/b]', '*x*[\\/b]\n'],
  ] as const) expect(importDocument(input, { from: 'bbcode' }).source).toBe(expected)
})

it('still leaves an opening tag with no close as text', () => {
  expect(importDocument('[b]x', { from: 'bbcode' }).source).toBe('[b]x\n')
})
