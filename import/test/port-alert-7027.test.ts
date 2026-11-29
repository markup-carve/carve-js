import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('0.1 import carryover', () => {
  // Port of test/a-markdown-github-alert-imports-as-an-admonition.test.ts in JS 0.1.17 (carve#7027).
  it('keeps the alert boundary around quote spacing and hard breaks', () => {
    expect(importDocument('>  [!NOTE]\n> x\n', { from: 'gfm' }).source).toBe('::: note\nx\n:::\n')
    expect(importDocument('> [!NOTE] \n> x\n', { from: 'gfm' }).source).toBe('::: note\nx\n:::\n')
    expect(importDocument('> [!NOTE]\t\n> x\n', { from: 'gfm' }).source).toBe('::: note\nx\n:::\n')
    expect(importDocument('> [!TIP]  \n> x\n', { from: 'gfm' }).source).toBe('> [!TIP]\\\n> x\n')
    expect(importDocument('> [!TIP]\t  \n> x\n', { from: 'gfm' }).source).toBe('> [!TIP]\t\\\n> x\n')
    expect(importDocument('a\t  \nb\n', { from: 'gfm' }).source).toBe('a\t\\\nb\n')
  })

  it('checks 500 varied alert bodies across all five recognized kinds', () => {
    const kinds = [['NOTE', 'note'], ['TIP', 'tip'], ['IMPORTANT', 'info'], ['WARNING', 'warning'], ['CAUTION', 'danger']]
    for (let i = 0; i < 500; i++) {
      const [kind, mapped] = kinds[i % kinds.length]!
      const body = `body${i}`
      expect(importDocument(`>  [!${kind}]\n> ${body}\n`, { from: 'gfm' }).source)
        .toBe(`::: ${mapped}\n${body}\n:::\n`)
      expect(importDocument(`> [!${kind}]  \n> ${body}\n`, { from: 'gfm' }).source)
        .toBe(`> [!${kind}]\\\n> ${body}\n`)
    }
  })
})
