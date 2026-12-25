import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

describe('C2-M-009: footnote carriers on ordinary elements', () => {
  it.each([
    ['<a href="/x" data-carve-footnote-label="a">b</a>', '[b](/x)\n', 'data-carve-footnote-label'],
    ['<ul><li data-carve-inline-footnote>x</li></ul>', '- x\n', 'data-carve-inline-footnote'],
    ['<p data-carve-inline-footnote>x</p>', 'x\n', 'data-carve-inline-footnote'],
    ['<a href="/x" data-carve-snippet-mark>b</a>', '[b](/x)\n', 'data-carve-snippet-mark'],
  ])('reports %s', (html, source, carrier) => {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe(source)
    expect(result.diagnostics.map(row => row.code)).toEqual(['import-carrier-ignored'])
    expect(result.diagnostics[0]?.message).toMatch(new RegExp(`^Carrier ${carrier} ignored: `))
  })

  it.each(['a[^n]\n\n[^n]: b\n', 'a^[b]\n', 'a[^n-1] c[^n-1]\n\n[^n-1]: b\n'])('stays silent on the note of %j', source => {
    const result = importDocument(render(source, { roundtrip: true }), { from: 'html', rawHtml: true })
    expect(result.source).toBe(source)
    expect(result.diagnostics.map(row => row.code)).not.toContain('import-carrier-ignored')
  })
})
