import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `djotToCarve`.
const cases: [string, string][] = [
  ['text\n\n[^a]: unused note\n', 'text\n\n[^a]: unused note\n'],
  ['t[^a]\n\n[^a]: A\n\n[^z]: Z `c`\n', 't[^a]\n\n[^a]: A\n\n[^z]: Z `c`\n'],
  ['[^a]: x [^b]\n\n[^b]: y\n', '[^a]: x [^b]\n\n[^b]: y\n'],
  ['> q\n\n[^a]: - item\n\n      more\n', '> q\n\n[^a]: - item\n\n  more\n'],
  ['t `c` |\n\n[^q]: q\n', 't `c` |\n\n[^q]: q\n'],
  ['text\n\n```\n[^2]: fake\n```\n\n[^1]: one\n\n[^2]: two\n', 'text\n\n```\n[^2]: fake\n```\n\n[^1]: one\n\n[^2]: two\n'],
  ['t[^a]\n\n[^a]: A [^c]\n\n[^b]: B\n\n[^c]: C\n', 't[^a]\n\n[^a]: A [^c]\n\n[^b]: B\n\n[^c]: C\n'],
  ['text\n\n[^2]: two\n\n[^1]: one\n\n[^toString]: ts\n', 'text\n\n[^2]: two\n\n[^1]: one\n\n[^toString]: ts\n'],
]

describe('carve-js#5908: Djot import keeps a footnote definition no reference reaches', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(expected)
    expect(result.diagnostics).toEqual([])
  })

  // markup-carve/carve#7094: an unreferenced note keeps its authored place among the definitions, as in 0.1.17.
  it('keeps an unreferenced note in source order among the definitions', () => {
    expect(importDocument('t[^b]\n\n[^a]: one\n\n[^b]: two\n', { from: 'djot' }).source).toBe('t[^b]\n\n[^a]: one\n\n[^b]: two\n')
  })
})
