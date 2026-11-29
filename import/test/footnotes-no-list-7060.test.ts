import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Port of carve-php 0.1.18 tests/TestCase/Converter/AnUnreferencedEndnotesSectionKeepsItsTextTest.php.
describe('carve#7060: an endnotes section needs an ordered list', () => {
  it('keeps a paragraph as ordinary content without a repair diagnostic', () => {
    const input = '<section role="doc-endnotes"><p>x</p></section>'
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toBe('x\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual([])
  })

  it('reports a heading ID carrier on a section without an opening heading', () => {
    // Follow-up to the 0.1.18 no-list content assertion above; C2-H-184/186 and C2-M-009.
    const input = '<section role="doc-endnotes" data-carve-explicit-id=""><p>x</p></section>'
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toBe('x\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-carrier-ignored'])
  })

  it('reads children in place for either footnote marker', () => {
    for (const marker of ['role="doc-endnotes"', 'class="footnotes"']) {
      const input = `<p>before</p><section ${marker}><p>one</p><p>two</p></section><p>after</p>`
      const result = importDocument(input, { from: 'html' })
      expect(result.source).toBe('before\n\none\n\ntwo\n\nafter\n')
      expect(result.diagnostics.map(entry => entry.code)).toEqual([])
    }
  })

  it('keeps a heading and its following paragraph as ordinary blocks', () => {
    const result = importDocument('<section role="doc-endnotes" id="keep"><h2>Title</h2><p>x</p></section>',
      { from: 'html' })
    expect(result.source).toBe('{#keep}\n== Title\n\nx\n')
    expect(result.diagnostics.map(entry => entry.code)).not.toContain('import-structure-repaired')
  })

  it('keeps an id on a no-list section with no heading', () => {
    const result = importDocument('<section role="doc-endnotes" id="keep"><p>x</p></section>', { from: 'html' })
    expect(result.source).toBe('{#keep}\n:::\nx\n:::\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual([])
  })

  it('keeps classes beyond the footnote marker', () => {
    const result = importDocument('<section class="footnotes extra"><p>x</p></section>', { from: 'html' })
    expect(result.source).toBe('::: extra\nx\n:::\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual([])
  })

  it('keeps the first ordered list as a footnote section', () => {
    const input = '<p>a<a href="#fn1" role="doc-noteref">1</a></p>'
      + '<section role="doc-endnotes"><ol><li id="fn1"><p>note</p></li></ol></section>'
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toContain('[^1]: note')
    expect(result.diagnostics.map(entry => entry.code)).not.toContain('import-structure-repaired')
  })
})
