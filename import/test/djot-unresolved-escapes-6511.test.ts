import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each([
  [String.raw`[a][[l](u\)v)]`, String.raw`\[a]\[\[l](u\\)v)]` + '\n'],
  [String.raw`[a][[l](u\*v)]`, String.raw`\[a]\[\[l](u\\*v)]` + '\n'],
  [String.raw`[a][[l](u\ v)]`, String.raw`\[a]\[[l](u\\ v)]` + '\n'],
  [String.raw`[[a][b]][[l](u\)v)]`, String.raw`\[[a][b]]\[\[l](u\\)v)]` + '\n'],
  [String.raw`[a][[b][c]]`, String.raw`\[a]\[[b]\[c]]` + '\n'],
])('keeps authored escapes in unresolved nested destination %j', (input, expected) => {
  expect(importDocument(input, { from: 'djot' }).source).toBe(expected)
})
