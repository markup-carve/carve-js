import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each([
  ['# x {#x}\n\n[x][] ![x][]\n', '= x\n\n[x](#x) ![x](#x)\n'],
  ['# x {#x}\n\n![x][]\n', '= x\n\n![x](#x)\n'],
  ['# x {#x}\n\n![alt][x]\n', '= x\n\n![alt](#x)\n'],
  ['> ![x][]\n\n# x {#x}\n', '> ![x](#x)\n\n= x\n'],
  ['# x {#x}\n\n![x][] ![x](#x-1)\n', '= x\n\n![x](#x) ![x](#x-1)\n'],
  ['# x {#x}\n\n![x][]\n\n[x]: /u\n', '= x\n\n![x](/u)\n'],
])('points a Djot image reference to a heading at its native id: %j (carve-js#6356)', (input, source) => {
  expect(importDocument(input, { from: 'djot' }).source).toBe(source)
})
