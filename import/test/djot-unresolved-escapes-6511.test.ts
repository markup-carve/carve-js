import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { writtenAs } from '../../test/support/written-as.ts'

it.each([
  [String.raw`[a][[l](u\)v)]`, String.raw`\[a]\[\[l](u\\)v)]` + '\n'],
  [String.raw`[a][[l](u\*v)]`, String.raw`\[a]\[\[l](u\\*v)]` + '\n'],
  [String.raw`[a][[l](u\ v)]`, String.raw`\[a]\[[l](u\\ v)]` + '\n'],
  [String.raw`[a][foo\q [l](u\)v)]`, String.raw`\[a]\[foo\q \[l](u\\)v)]` + '\n'],
  [String.raw`[a][[l](u\*foo(bar)\*v)]`, String.raw`\[a]\[\[l](u\\*foo(bar)\\*v)]` + '\n'],
  [String.raw`[a][[l](u "a\*b")]`, String.raw`\[a]\[[l](u \"a*b\")]` + '\n'],
  [String.raw`[[a][b]][[l](u\)v)]`, String.raw`\[[a][b]]\[\[l](u\\)v)]` + '\n'],
  [String.raw`[a][[b][c]]`, String.raw`\[a]\[[b]\[c]]` + '\n'],
  ['[a `][`][[b][c]]', '\\[a `][`]\\[[b]\\[c]]\n'],
  ['[a `x][y`][[l](u\\)v)]', '\\[a `x][y`]\\[\\[l](u\\\\)v)]\n'],
  [String.raw`[a {% x ][ y %}][[l](u\)v)]`, String.raw`\[a ]\[\[l](u\\)v)]` + '\n'],
])('keeps authored escapes in unresolved nested destination %j', (input, expected) => {
  expect(importDocument(input, { from: 'djot' }).source).toEqual(writtenAs(expected))
})

it.each([
  [String.raw`[a][[^n] \[]`, String.raw`\[a][\[^n] []` + '\n'],
  [String.raw`[a][b \[]`, '[a][b []\n'],
  ['[a][]', '[a][]\n'],
])('C2-I-077: does not take an escaped bracket at the end of a label for the one that opens it: %j', (input, expected) => {
  expect(importDocument(input, { from: 'djot' }).source).toEqual(writtenAs(expected))
})
