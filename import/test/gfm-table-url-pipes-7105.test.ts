// Port of the 0.1.17 assertions in test/markdown-table-backslash-runs.test.ts (carve#7105).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('GFM table URL pipe escapes', () => {
  it.each([
    '| https://e.com/a\\|b | z |\n|---|---|\n',
    '| <https://e.com/a\\|b> | z |\n|---|---|\n',
  ])('consumes the table-row pipe escape before reading a URL', input => {
    const result = importDocument(input, { from: 'gfm' })
    expect(result.source).toBe('|= [https://e.com/a\\|b](https://e.com/a%7Cb) |= z |\n')
    expect(result.diagnostics.filter(entry => entry.channel !== 'import-assessment')).toEqual([])
  })

  it('keeps the URL escape outside a table', () => {
    const result = importDocument('<https://e.com/a\\|b>\n', { from: 'gfm' })
    expect(result.source).toContain('https://e.com/a%5C%7Cb')
  })
})
