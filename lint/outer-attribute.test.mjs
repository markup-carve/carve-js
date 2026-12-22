import { expect, it } from 'vitest'
import { lint } from './lint.ts'

it('uses the first unquoted closer even when an inner span formed (carve#8384)', () => {
  for (const inner of ['{a}', '{.c}', '{k="}"}']) {
    const text = '[]{[]' + inner
    for (const tail of ['}', '{b}}']) {
      expect(lint(text + tail)).toMatchObject([{ code: 'inline-attribute-as-text',
        range: { startOffset: 2, endOffset: text.length } }])
    }
  }
  expect(lint('[]{k="[]{a}"}')).toEqual([])
})
