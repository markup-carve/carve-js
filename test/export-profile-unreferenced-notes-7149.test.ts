import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

describe('a profile on an export keeps unreferenced footnote definitions (carve#7149)', () => {
  it('writes the definition under article as without a profile', () => {
    const tree = parse('x\n\n[^p]: n\n')
    expect(toMarkdown(tree, { profile: 'article' }).output).toBe('x\n\n[^p]: n\n')
    expect(toPlainText(tree, { profile: 'article' }).output).toBe('x\n\n[^p]: n\n')
    expect(toAnsi(tree, { profile: 'article', useColors: false }).output).toBe(toAnsi(tree, { useColors: false }).output)
  })

  it('keeps an unreferenced definition beside a referenced one', () => {
    const tree = parse('A [^n].\n\n[^n]: note\n\n[^p]: other\n')
    expect(toMarkdown(tree, { profile: 'article' }).output).toBe('A [^n].\n\n[^n]: note\n[^p]: other\n')
  })

  it('writes no definition under a profile that degrades footnotes', () => {
    const tree = parse('A [^n].\n\n[^n]: note\n\n[^p]: other\n')
    for (const profile of ['comment', 'minimal'] as const) {
      for (const write of [toMarkdown, toPlainText, toAnsi]) {
        const output = write(tree, { profile }).output
        expect(output).not.toContain('note')
        expect(output).not.toContain('other')
      }
    }
  })
})
