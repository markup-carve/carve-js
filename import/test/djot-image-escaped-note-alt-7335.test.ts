import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

describe('carve#7335: escaped punctuation in a Djot image note label', () => {
  it('keeps the parsed label text in the image alt', () => {
    const result = importDocument('![T[^a\\[b]c]](/i)', { from: 'djot' })
    expect(result.source).toBe('![Ta\\\\[bc]](/i)\n')
    expect(render(result.source)).toBe('<img src="/i" alt="Ta\\[bc]">')
    expect(result.diagnostics).toEqual([])
  })

  it('keeps the same alt text in a list, quote, and resolved reference', () => {
    for (const input of ['- ![T[^a\\[b]c]](/i)', '> ![T[^a\\[b]c]](/i)',
      '![T[^a\\[b]c]][x]\n\n[x]: /i']) {
      const result = importDocument(input, { from: 'djot' })
      expect(render(result.source)).toContain('<img src="/i" alt="Ta\\[bc]">')
      expect(result.diagnostics).toEqual([])
    }
  })

  it('keeps the text in an unresolved image reference carrier', () => {
    const result = importDocument('![T[^a\\[b]c]][missing]', { from: 'djot' })
    expect(result.source).toBe('![Ta\\\\[bc]][missing]\n')
  })
})
