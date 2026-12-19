import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps GFM colon runs as paragraph text at block and list item starts', () => {
  for (const text of [':: term', '::: warning', '::::', '::::: note']) {
    for (const prefix of ['', '- first\n- ', '- ']) {
      const suffix = prefix === '- ' ? '\n- next\n' : '\n'
      const result = importDocument(prefix + text + suffix, { from: 'gfm' })
      expect(result.source).toBe(prefix + '\\' + text + suffix)
    }
  }
})

it('leaves ordinary colons alone and respects opt-in GFM divs', () => {
  const prose = '- time: noon\n- a :: b\n- ::\n- :::!\n'
  expect(importDocument(prose, { from: 'gfm' }).source).toBe(prose)
  const div = '- ::: note\n  hi\n  :::\n'
  expect(importDocument(div, { from: 'gfm', fencedDivs: true }).source).toBe(div)
})
