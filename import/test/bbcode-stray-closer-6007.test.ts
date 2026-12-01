import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('drops an unmatched BBCode closing tag without changing adjacent text (carve-js#6007)', () => {
  expect(importDocument('no open [/quote] here', { from: 'bbcode' }).source).toBe('no open  here\n')
})

it('consumes stray closers in and outside another tag while keeping matched tags', () => {
  for (const [input, expected] of [
    ['a[/b]z', 'az\n'],
    ['[b]x[/i]y[/b]', '*xy*\n'],
    ['a[/list]z', 'az\n'],
    ['[b]x[/b][/b]', '*x*\n'],
  ] as const) expect(importDocument(input, { from: 'bbcode' }).source).toBe(expected)
})

it('still leaves an opening tag with no close as text', () => {
  expect(importDocument('[b]x', { from: 'bbcode' }).source).toBe('[b]x\n')
})
