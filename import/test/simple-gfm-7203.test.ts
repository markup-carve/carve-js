import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve#7203 direct GFM list import', () => {
  it('retains the hub result across item counts, inline content, and nested items', () => {
    const values = ['alpha', 'Beta 42', '*v0*', '`code1`', 'foo *bar* baz', 'n9 `x`']
    for (let count = 1; count <= 80; count++) {
      const lines: string[] = []
      for (let at = 0; at < count; at++) {
        lines.push(`- item ${at} ${values[at % values.length]}`)
        if (at % 4 === 0) lines.push(`  - nested ${values[(at + 1) % values.length]}`)
        if (at % 6 === 0) lines.push('  - nested two')
      }
      const input = `${lines.join('\n')}\n`
      expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
    }
  })

  it('leaves other list syntax and siblings on the hub path', () => {
    for (const input of [
      '> - quoted\n> - list\n',
      '1. ordered\n2. list\n',
      '- first\n\n- second\n',
      '- first\n    - deeper\n',
      '- first\n  paragraph continuation\n',
      '- a\n-  b\n',
      '- a\n-     b\n',
      '- a\n  -  b\n',
      '- first\n\nSibling.\n',
      '- *strong*\n',
      '- first [link](https://example.test)\n',
    ]) expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
  })
})
