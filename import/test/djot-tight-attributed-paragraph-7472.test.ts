import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const CASES: readonly (readonly [string, string, string])[] = [
  ['a heading', '- # h\n  {.c}\n  p\n- n\n', '- = h\n\n  {.c}\n  p\n- n\n'],
  ['a code block', '- ```\n  x\n  ```\n  {.c}\n  p\n- n\n', '- ```\n  x\n  ```\n\n  {.c}\n  p\n- n\n'],
  ['a nested list', '- a\n\n  - li\n\n  {.c}\n  p\n- n\n', '- a\n  - li\n\n  {.c}\n  p\n- n\n'],
  ['a heading of an ordered item', '1. # h\n   {.c}\n   p\n2. n\n', '. = h\n\n  {.c}\n  p\n. n\n'],
  ['a heading of a task item', '- [ ] a\n- [x] # h\n  {.c}\n  p\n', '- [ ] a\n- [x] = h\n\n  {.c}\n  p\n'],
  ['a heading of a quoted item', '> - # h\n>   {.c}\n>   p\n> - n\n', '> - = h\n>\n>   {.c}\n>   p\n> - n\n'],
]

it.each(CASES)('keeps a Djot list tight with an attributed paragraph after %s (carve#7472)', (_, input, source) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([])
})

it('keeps a Djot list loose when djot.js reads it as loose', () => {
  const source = '- = h\n\n  {.c}\n  p\n\n- n\n'
  expect(importDocument('- # h\n  {.c}\n  p\n\n- n\n', { from: 'djot' }).source).toBe(source)
})
