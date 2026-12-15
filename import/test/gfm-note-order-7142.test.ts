import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `markdownToCarve(input, 'gfm')`.
const cases: [string, string][] = [
  ['t[^b] [^a]\n\n[^a]: one\n\n[^b]: two\n', 't[^b] [^a]\n\n[^a]: one\n\n[^b]: two\n'],
  ['t[^b]\n\n[^a]: one\n\n[^b]: two\n', 't[^b]\n\n[^a]: one\n\n[^b]: two\n'],
  ['t[^a] [^b]\n\n[^b]: one\n\n[^a]: two\n\n[^b]: three\n', 't[^a] [^b]\n\n[^b]: one\n\n[^a]: two\n'],
  ['[^b]: B\n\nt[^a] [^b]\n\n[^a]: A\n\nend\n', 't[^a] [^b]\n\nend\n\n[^b]: B\n\n[^a]: A\n'],
  ['t[^2] [^1] [^10]\n\n[^10]: x\n\n[^1]: one\n\n[^2]: two\n', 't[^2] [^1] [^10]\n\n[^10]: x\n\n[^1]: one\n\n[^2]: two\n'],
  ['| h |\n|---|\n| c[^z] [^a] |\n\n[^z]: Z\n\n[^a]: A\n', '|= h |\n| c[^z] [^a] |\n\n[^z]: Z\n\n[^a]: A\n'],
  ['t[^b] [^a]\n\n- x\n\n  [^b]: two\n\n[^a]: one\n', 't[^b] [^a]\n\n- x\n\n[^b]: two\n\n[^a]: one\n'],
]

describe('carve#7142: GFM import keeps footnote definitions in source order', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })
})

// Expected outputs are carve-rs 0.2.2: a renamed table-cell label keeps its definition's place (carve-js#6610).
const tableLabelCases: [string, string][] = [
  ['[^l b|c]: One.\n\n[^z]: Two.\n\n| T[^z] [^l b\\|c] |\n|---|\n',
    '|= T[^z] [^l%20b%7Cc] |\n\n[^l%20b%7Cc]: One.\n\n[^z]: Two.\n'],
  ['[^café|b]: One.\n\n[^z]: Two.\n\n[^café%7Cb]: Three.\n\n| T[^z] [^café\\|b] [^café%7Cb] |\n|---|\n',
    '|= T[^z] [^caf%C3%A9%7Cb] [^café%7Cb] |\n\n[^caf%C3%A9%7Cb]: One.\n\n[^z]: Two.\n\n[^café%7Cb]: Three.\n'],
  ['[^a%7Cb]: One.\n\n[^z]: Two.\n\n[^a|b]: Three.\n\n| T[^z] [^a\\|b] [^a%7Cb] |\n|---|\n',
    '|= T[^z] [^a\\|b] [^a%7Cb] |\n\n[^a%7Cb]: One.\n\n[^z]: Two.\n\n[^a\\|b]: Three.\n'],
]

describe('carve-js#6610: a table-cell label keeps its definition in source order', () => {
  it.each(tableLabelCases)('imports %j', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })
})
