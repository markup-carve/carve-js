import { expect, it } from 'vitest'
import { lint } from './lint.ts'

it('skips the initial BOM for fence columns but counts its bytes (carve#8273)', () => {
  expect(lint('\uFEFF```\nabc\n```\n', { rules: { 'fence-closer-indented': 'on' } })).toEqual([])
  expect(lint('\uFEFF```\nabc\n  ```\n', { rules: { 'fence-closer-indented': 'on' } })).toContainEqual(expect.objectContaining({
    code: 'fence-closer-indented', range: { startOffset: 13, endOffset: 16 },
  }))
})
