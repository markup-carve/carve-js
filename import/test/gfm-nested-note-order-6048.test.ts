import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `markdownToCarve(input, 'gfm')`, except `[l]` for its `[l][]`.
const cases: [string, string][] = [
  ['x[^a]\n\n[^a]: outer[^b]\n\n    [^b]: inner\n', 'x[^a]\n\n[^a]: outer[^b]\n\n[^b]: inner\n'],
  ['x[^c][^a]\n\n[^a]: A[^b]\n\n    [^b]: B\n\n[^c]: C\n', 'x[^c][^a]\n\n[^a]: A[^b]\n\n[^b]: B\n\n[^c]: C\n'],
  ['x[^a]\n\n[^a]: A\n\n    [^b]: B\n', 'x[^a]\n\n[^a]: A\n\n[^b]: B\n'],
  ['x[^a]\n\n[^a]: o[^b] <https://e.x/a>\n\n    [^b]: i <https://e.x/b>\n',
    'x[^a]\n\n[^a]: o[^b] <https://e.x/a>\n\n[^b]: i <https://e.x/b>\n'],
  ['x[^a][^b]\n\n[^a]: outer [l]\n\n    [^b]: inner [l]\n\n[l]: /u\n', 'x[^a][^b]\n\n[^a]: outer [l]\n\n[^b]: inner [l]\n\n[l]: /u\n'],
]

describe('carve-js#6048: GFM import writes a nested footnote definition after its parent', () => {
  it.each(cases)('imports %j in source order', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })
})
