import { describe, expect, it } from 'vitest'
import { importDocument, ImportLimitError } from '../public/index.ts'

const result = (input: string, maxNodes: number) => importDocument(input, { from: 'html', maxNodes })

describe('carve#7102 HTML table slot budget', () => {
  // Port the node/slot distinction of 0.1.17:test/html-import.test.ts (the span clamp and
  // math node-count assertions); the SVG acceptance is the #7102 regression case.
  it('counts parsed SVG nodes but no discarded table slots', () => {
    const imported = result('<svg><td colspan="1000">x</td></svg>', 10)
    expect({ source: imported.source, children: imported.document.children,
      codes: imported.diagnostics.map(diagnostic => diagnostic.code) })
      .toEqual({ source: '\n', children: [], codes: ['import-element-dropped'] })
  })

  it('does not charge a foreign cell inside a real table', () => {
    const input = '<table><tr><td>a<svg><td colspan="1000">x</td></svg></td></tr></table>'
    const expected = importDocument(input, { from: 'html' })
    expect(result(input, 10).source).toBe(expected.source)
  })

  it('does not charge a MathML cell that is read as text', () => {
    const input = '<math><mtext><td colspan="1000">x</td></mtext></math>'
    const expected = importDocument(input, { from: 'html' })
    expect(result(input, 10).source).toBe(expected.source)
  })

  it('counts template contents as nodes without charging their table slots', () => {
    const input = '<template><div><table><tr><td colspan="1000">x</td></tr></table></div></template>'
    expect(result(input, 7).document.children).toEqual([])
  })

  it.each([
    '<ul><div><table><tr><td colspan="1000">x</td></tr></table></div></ul>',
    '<dl><div><table><tr><td colspan="1000">x</td></tr></table></div></dl>',
    '<section role="doc-endnotes"><ol><li><table><tr><td colspan="1000">x</td></tr></table></li></ol></section>',
  ])('does not charge a table inside discarded content: %s', input => {
    const expected = importDocument(input, { from: 'html' })
    expect(result(input, 10).source).toBe(expected.source)
  })

  it('charges a table in an endnotes section without a list, which #7060 imports as ordinary content', () => {
    const input = '<section role="doc-endnotes"><table><tr><td colspan="1000">x</td></tr></table></section>'
    expect(() => result(input, 10)).toThrow(ImportLimitError)
    expect(importDocument(input, { from: 'html' }).document.children[0]?.type).toBe('table')
  })

  it('charges a table inside a footnote item the importer reads', () => {
    const input = '<section role="doc-endnotes"><ol><li id="fn-a"><table><tr><td colspan="1000">x</td></tr></table></li></ol></section>'
    expect(() => result(input, 1006)).toThrow(ImportLimitError)
    expect(result(input, 1007).document.children[0]?.type).toBe('footnote')
  })

  it('charges nested tables that the cell reader builds', () => {
    const input = '<table><tr><td>z<table><tr><td colspan="3">x</td></tr></table></td></tr></table>'
    expect(() => result(input, 11)).toThrow(ImportLimitError)
    expect(result(input, 12).document.children[0]?.type).toBe('table')
  })

  it('charges a table read inside a figure caption', () => {
    const input = '<figure><figcaption><table><tr><td colspan="1000">x</td></tr></table></figcaption></figure>'
    expect(() => result(input, 10)).toThrow(ImportLimitError)
    expect(result(input, 1006).document.children[0]?.type).toBe('figure_group')
  })

  it.each(['summary', 'legend', 'dt'])('charges a table under orphan <%s>', name => {
    const input = `<${name}><table><tr><td colspan="1000">x</td></tr></table></${name}>`
    expect(() => result(input, 10)).toThrow(ImportLimitError)
    expect(result(input, 1006).document.children[0]?.type).toBe('table')
  })

  it('charges a table unwrapped from a direct figure-group picture', () => {
    const input = '<figure class="carve-figure-group"><picture><table><tr><td colspan="1000">x</td></tr></table></picture></figure>'
    expect(() => result(input, 20)).toThrow(ImportLimitError)
    expect(importDocument(input, { from: 'html' }).document.children[0]?.type).toBe('figure_group')
  })

  it('does not charge table slots read inline by a role-based heading', () => {
    const input = '<div role="heading" aria-level="7"><table><tr><td colspan="1000">x</td></tr></table></div>'
    expect(result(input, 10).document.children[0]?.type).toBe('heading')
  })

  it.each([
    '<table><caption>one</caption><caption><table><tr><td colspan="1000">x</td></tr></table></caption><tr><td>z</td></tr></table>',
    '<figure><figcaption>one</figcaption><figcaption><table><tr><td colspan="1000">x</td></tr></table></figcaption></figure>',
    '<section role="doc-endnotes"><ol><li id="fn" data-carve-footnote-label="A  B"><table><tr><td colspan="1000">x</td></tr></table></li></ol></section>',
  ])('does not charge a table the reader drops or reads inline: %s', input => {
    const expected = importDocument(input, { from: 'html' })
    expect(result(input, 20).source).toBe(expected.source)
  })

  it('charges a table under a div whose heading level is not accepted', () => {
    const input = '<div role="heading" aria-level="5"><table><tr><td colspan="1000">x</td></tr></table></div>'
    expect(() => result(input, 10)).toThrow(ImportLimitError)
  })

  it('charges only the row slots left in the imported head group', () => {
    const input = '<table><tr><th colspan="2" rowspan="2">x</th></tr><tr><td>y</td></tr></table>'
    expect(() => result(input, 8)).toThrow(ImportLimitError)
    expect(result(input, 9).document.children[0]?.type).toBe('table')
  })

  it.each([
    ['<details><summary>', '</summary></details>'],
    ['<fieldset><legend>', '</legend></fieldset>'],
    ['<dl><dt>', '</dt></dl>'],
  ])('does not charge a table read inline under %s', (open, close) => {
    const input = `${open}<table><tr><td colspan="1000">x</td></tr></table>${close}`
    expect(result(input, 10).source).toBe(importDocument(input, { from: 'html' }).source)
  })

  it.each([1000, 1001])('charges a real colspan %i as 1,000 slots', span => {
    const input = `<table><tr><td colspan="${span}">x</td></tr></table>`
    expect(() => result(input, 1003)).toThrow(ImportLimitError)
    expect(result(input, 1004).document.children[0]?.type).toBe('table')
  })
})
