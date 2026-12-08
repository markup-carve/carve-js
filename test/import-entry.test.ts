import { describe, expect, it } from 'vitest'
import { CarveOptionError, importDocument as importHtmlOnly } from '../public/index.ts'
import { BBCODE_MAX_INPUT_LENGTH, BbcodeInputTooLargeError, importDocument, ImportInputError } from '../public/formats.ts'

describe('@markup-carve/carve/import', () => {
  it.each([
    ['markdown', '# Hi *there*\n', '= Hi /there/\n'],
    ['gfm', '~~gone~~\n', '{-gone-}\n'],
    ['djot', '_hi_ *there*\n', '/hi/ *there*\n'],
    ['bbcode', '[b]bold[/b]', '*bold*\n'],
    ['html', '<p><em>hi</em></p>', '/hi/\n'],
  ] as const)('imports %s and writes the source with the engine writer', (from, input, expected) => {
    const result = importDocument(input, { from })
    expect(result.source).toBe(expected)
    expect(result.tree.type).toBe('document')
  })

  it('refuses an unknown format or option, and the core entry stays HTML only (C2-T-005)', () => {
    expect(() => importDocument('a', { from: 'rst' } as never)).toThrow(CarveOptionError)
    expect(() => importDocument('a', { from: 'markdown', adapter: 'word' } as never)).toThrow(CarveOptionError)
    expect(() => importHtmlOnly('a', { from: 'markdown' } as never)).toThrow(CarveOptionError)
  })

  it('returns construct records on request (carve-js#5133)', () => {
    expect(importDocument('**Hello**', { from: 'markdown', constructs: true }).constructs).toEqual([
      { construct: 'strong', node: 'strong', status: 'preserved', range: { startOffset: 0, endOffset: 9 } },
    ])
    expect(() => importDocument('a', { from: 'markdown', constructs: 'yes' } as never)).toThrow(CarveOptionError)
  })

  it('accepts and applies the loss options on every format entry (carve-js#5985)', () => {
    for (const [from, input] of [
      ['markdown', 'a <wbr> b'], ['gfm', 'a <wbr> b'], ['djot', 'a <wbr> b'],
      ['bbcode', '[b]a[/b]'], ['html', 'a<wbr>b'],
    ] as const) {
      const ordinary = importDocument(input, { from })
      const capped = importDocument(input, { from, maxLosses: 0 })
      const allowed = importDocument(input, { from, allowLosses: ['import-element-dropped'] })
      expect(capped.source).toBe(ordinary.source)
      expect(allowed.source).toBe(ordinary.source)
      expect(capped.diagnostics.filter(entry => entry.channel === 'render-loss')).toEqual([])
      expect(allowed.diagnostics.some(entry => entry.code === 'import-element-dropped')).toBe(false)
    }
    const lossy = importDocument('a<wbr>b', { from: 'html' })
    expect(lossy.diagnostics.some(entry => entry.code === 'import-element-dropped')).toBe(true)
    expect(importDocument('a<wbr>b', { from: 'html', maxLosses: 0 }).suppressedDiagnostics).toBeGreaterThan(0)
    expect(() => importDocument('a', { from: 'gfm', maxLosses: -1 })).toThrow(CarveOptionError)
    expect(() => importDocument('a', { from: 'gfm', allowLosses: ['not-a-code'] as never })).toThrow(CarveOptionError)
  })

  it('refuses BBCode past its limit with a typed input error', () => {
    expect(() => importDocument('x'.repeat(BBCODE_MAX_INPUT_LENGTH + 1), { from: 'bbcode' })).toThrow(BbcodeInputTooLargeError)
    expect(() => importDocument('x'.repeat(BBCODE_MAX_INPUT_LENGTH + 1), { from: 'bbcode' })).toThrow(ImportInputError)
  })
})
