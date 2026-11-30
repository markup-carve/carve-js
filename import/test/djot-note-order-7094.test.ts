import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Port of 0.1 test/a-djot-item-on-a-note-marker-line-keeps-its-content-column.test.ts.
it('keeps a Djot footnote definition before its reference', () => {
  const input = '[^1]: - a\n\n        > q\n\nt[^1]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe(`${input}\n`)
  expect(imported.diagnostics).toEqual([])
})

it('keeps Djot notes between authored paragraphs', () => {
  const imported = importDocument('before\n\n[^a]: one\n\nafter[^a]', { from: 'djot' })
  expect(imported.source).toBe('before\n\n[^a]: one\n\nafter[^a]\n')
  expect(imported.diagnostics).toEqual([])
})

it('places a Djot note after the paragraph before it in a section', () => {
  const input = '# H\n\na\n\n[^x]: note\n\nb[^x]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe('= H\n\na\n\n[^x]: note\n\nb[^x]\n')
  expect(imported.diagnostics).toEqual([])
  expect(importDocument(input, { from: 'djot', constructs: true }).source).toBe(imported.source)
})

// 0.1.17 djotToCarve reads image alt text without note references.
it('omits note references from Djot image alt text', () => {
  const input = '![x[^a]](img.png)\n\n[^b]: B\n\nmid[^b]\n\n[^c]: C\n\nend[^c]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe('![x](img.png)\n\n[^b]: B\n\nmid[^b]\n\n[^c]: C\n\nend[^c]\n')
  expect(imported.diagnostics).toEqual([])
})

it('keeps numeric note definitions in source order at one block boundary', () => {
  const input = 'a\n\n[^2]: B\n\n[^1]: A\n\nz[^1][^2]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe('a\n\n[^2]: B\n\n[^1]: A\n\nz[^1][^2]\n')
  expect(imported.diagnostics).toEqual([])
})

it('places notes referenced from another note at their authored position', () => {
  const input = '[^a]: A [^b]\n\n[^b]: B\n\ntext[^a]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe('[^a]: A [^b]\n\n[^b]: B\n\ntext[^a]\n')
  expect(imported.diagnostics).toEqual([])
})

it('keeps definitions after the final paragraph in source order', () => {
  const input = 'text[^a][^b]\n\n[^b]: B\n\n[^a]: A'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe('text[^a][^b]\n\n[^b]: B\n\n[^a]: A\n')
  expect(imported.diagnostics).toEqual([])
})

it('leaves one terminal definition in place', () => {
  const input = 'text[^a]\n\n[^a]: body'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe(`${input}\n`)
  expect(imported.diagnostics).toEqual([])
})

// 0.1.17 djotToCarve keeps a paragraph that holds only a hard break.
it('counts a Djot paragraph of one hard break as a block', () => {
  const input = 'before\n\n\\\n\n[^a]: A\n\nafter[^a]'
  const imported = importDocument(input, { from: 'djot' })
  expect(imported.source).toBe(`${input}\n`)
  expect(imported.diagnostics).toEqual([])
})

it('keeps trailing Djot hard breaks that 0.1 kept', () => {
  for (const [input, output] of [['a\\\n\nb', 'a\\\n\nb\n'], ['\\', '\\\n'], ['> \\', '> \\\n'], ['- \\', '- \\\n'],
    ['# a\\', '= a\\\n'], ['[^1]: x\\\n\nend[^1]', '[^1]: x\\\n\nend[^1]\n']]) {
    expect(importDocument(input!, { from: 'djot' }).source).toBe(output)
  }
})

it('keeps a trailing Djot hard break inside a sole link child', () => {
  for (const [input, output] of [['[x\\\n](u)', '[x\\\n](u)\n'], ['- [x\\\n](u)', '- [x\\\n  ](u)\n'],
    ['_[x\\\n](u)_', '/[x\\\n](u)/\n']]) {
    expect(importDocument(input!, { from: 'djot' }).source).toBe(output)
  }
})

it('keeps an authored raw inline that spells the break marker', () => {
  const input = 'a\\\n\nb\\\n`<!--carve-hub-break-->`{=html}'
  expect(importDocument(input, { from: 'djot' }).source).toContain('carve-hub-break')
  const elsewhere = 'a\\\n\nb\n\n`<!--carve-hub-break-->`{=html}'
  expect(importDocument(elsewhere, { from: 'djot' }).source).toBe('a\\\n\nb\n\n`<!--carve-hub-break-->`{=html}\n')
})

it('omits note references nested in Djot image alt text', () => {
  expect(importDocument('![x _y_ [^a] z](i.png)', { from: 'djot' }).source).toBe('![x y  z](i.png)\n')
})

it('omits note references from the alt text of an unresolved Djot image', () => {
  expect(importDocument('![x _y_ [^a] z][missing]', { from: 'djot' }).source).toBe('![x y  z][missing]\n')
})

it('counts a paragraph of Unicode spaces before a note', () => {
  expect(importDocument('a\n\n\u00a0\n\n[^n]: N\n\nb[^n]', { from: 'djot' }).source).toBe('a\n\n\u00a0\n\n[^n]: N\n\nb[^n]\n')
})
