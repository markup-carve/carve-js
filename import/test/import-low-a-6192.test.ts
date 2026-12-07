import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each([
  ['![a [l](/z)][r]', '![a l][r]'],
  ['![a *l*][r]', '![a l][r]'],
  ['![a [l](/z) b][r]', '![a l b][r]'],
  ['![[foo]: /bar][r]', '![[foo]: /bar][r]'],
  ['![[^n]: note][r]', '![[^n]: note][r]'],
  ['![[foo]: /bar [l](/z)][r]', '![[foo]: /bar l][r]'],
])('keeps the authored reference form of a GFM image with formatted alt text', (input, expected) => {
  expect(importDocument(`${input}\n\n[r]: /o\n`, { from: 'gfm' }).source).toBe(`${expected}\n\n[r]: /o\n`)
})
