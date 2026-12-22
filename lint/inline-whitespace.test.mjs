import { expect, it } from 'vitest'
import { lint } from './lint.ts'

it('uses block whitespace after a refused colon marker (carve#8401)', () => {
  expect(lint(':::\ufeff')).toMatchObject([{ code: 'block-marker-as-text', range: { startOffset: 0, endOffset: 6 } }])
  expect(lint('\ufeff::: box\nx\n:::')).toEqual([])
})

it('distinguishes an interior BOM from inline whitespace on either side (carve#8393)', () => {
  expect(lint('/a\ufeff')).toMatchObject([{ code: 'unclosed-inline-emphasis', range: { startOffset: 0, endOffset: 1 } }])
  expect(lint('a\ufeff*x')).toEqual([])
  expect(lint('a\u00a0*x')).toMatchObject([{ code: 'unclosed-inline-emphasis' }])
  expect(lint('/a\t')).toEqual([])
})
