import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const html = (input: string): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

// Port of carve-js 0.1.17 test/an-import-loses-only-what-it-declares.test.ts.
describe('carve-js#5839: a nested endnotes section reports its move (C2-H-158, C2-M-082)', () => {
  const note = '<section role="doc-endnotes"><ol><li id="fn1"><p>n</p></li></ol></section>'
  const ref = '<p>a<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a></p>'

  it('reports the section inside a div with a paragraph after it', () => {
    expect(html(`<div>${ref}${note}</div><p>after</p>`)).toEqual({
      source: ':::\na[^1]\n:::\n\nafter\n\n[^1]: n\n', codes: ['import-structure-repaired'] })
  })

  it('writes no nested directive, which would place nothing', () => {
    expect(html(`<div>${ref}${note}<p>x</p></div>`)).toEqual({
      source: ':::\na[^1]\n\nx\n:::\n\n[^1]: n\n', codes: ['import-structure-repaired'] })
  })

  it('keeps a top-level section in place without a report', () => {
    expect(html(`${ref}${note}<p>z</p>`)).toEqual({ source: 'a[^1]\n\n::: footnotes\n\n:::\n\nz\n\n[^1]: n\n', codes: [] })
    expect(html(`<html><body>${ref}${note}<p>z</p></body></html>`).codes).toEqual([])
  })
})
