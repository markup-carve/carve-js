import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

const html = (input: string): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

describe('carve#7140: a footnote section in a heading section is top-level (C2-H-026, C2-H-158, C2-M-082)', () => {
  const note = '<section role="doc-endnotes"><ol><li id="fn1"><p>n</p></li></ol></section>'
  const ref = '<p>a<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a></p>'

  it('keeps the directive of a rendered section without a report', () => {
    const source = '== H\n\na[^1]\n\n::: footnotes\n:::\n\nz\n\n[^1]: n\n'
    expect(html(render(source))).toEqual({
      source: '{#H}\n== H\n\na[^1]\n\n::: footnotes\n\n:::\n\nz\n\n[^1]: n\n', codes: [] })
  })

  it('reads the blocks behind the heading section as behind the notes', () => {
    expect(html(`<section id="H"><h2>H</h2>${ref}${note}</section><p>z</p>`)).toEqual({
      source: '{#H}\n== H\n\na[^1]\n\n::: footnotes\n\n:::\n\nz\n\n[^1]: n\n', codes: [] })
    expect(html(`<section id="H"><h2>H</h2>${ref}<section id="S"><h3>S</h3>${note}</section></section><p>z</p>`).codes)
      .toEqual([])
  })

  it('writes no directive for notes that end the document', () => {
    expect(html(`<section id="H"><h2>H</h2>${ref}${note}</section>`)).toEqual({
      source: '{#H}\n== H\n\na[^1]\n\n[^1]: n\n', codes: [] })
  })

  it('still reports a section in a container block, in or around the heading section', () => {
    expect(html(`<section id="H"><h2>H</h2>${ref}<div>${note}</div><p>z</p></section>`).codes)
      .toEqual(['import-structure-repaired'])
    expect(html(`<blockquote><section id="H"><h2>H</h2>${ref}${note}<p>z</p></section></blockquote>`).codes)
      .toEqual(['import-structure-repaired'])
    expect(html(`<section>${ref}${note}<p>z</p></section>`).codes).toContain('import-structure-repaired')
  })
})
