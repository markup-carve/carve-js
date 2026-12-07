import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#6094: table labels beside lazy footnote text', () => {
  it('keeps a lazy list line as text', () => {
    expect(imported('- item\n[^a b|c]: Note.\n\n| [^a b\\|c] |\n|---|\n'))
      .toBe('- item\n  \\[^a b|c]: Note.\n\n|= \\[^a b\\|c] |\n')
  })

  it('does not read table-shaped note body text as a table', () => {
    expect(imported('[^a|b]: Note.\n| T[^a\\|b] |\n|---|\n'))
      .toBe('[^a|b]: Note.\n  \\| T\\[^a|b] |\n  \\|-\\--|\n')
  })
})
