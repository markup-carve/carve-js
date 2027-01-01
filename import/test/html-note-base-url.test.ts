import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const PAGE = 'https://example.org/page'

const read = (href: string, base: string | undefined, { label = '', wrap = 'a' } = {}) => {
  const anchor = `<a id="fnref1" href="${href}" role="doc-noteref">1</a>`
  const mark = wrap === 'sup' ? `<sup class="footnote-ref"><a href="${href}">1</a></sup>` : anchor
  return importDocument(`<html><head>${base === undefined ? '<title>t</title>' : `<base href="${base}">`}</head><body><p>A${mark}</p>
<section role="doc-endnotes"><ol><li id="fn1"${label}><p>Note.</p></li></ol></section></body></html>`, { from: 'html' })
}

describe('C2-M-062: a note reference that spells the address of its own page', () => {
  it.each([
    ['the address of the page', `${PAGE}#fn1`, PAGE],
    ['a base with a fragment', `${PAGE}#fn1`, `${PAGE}#top`],
    ['a path against the base', 'page#fn1', PAGE],
    ['another spelling of the host', 'https://EXAMPLE.org:443/page#fn1', PAGE],
    ['a note that is not there', `${PAGE}#fn9`, PAGE],
  ])('reads as its fragment alone: %s', (_name, href, base) => {
    const relative = href.slice(href.indexOf('#'))
    for (const options of [{}, { label: ' data-carve-footnote-label="k"' }, { label: ' data-carve-inline-footnote' }, { wrap: 'sup' }]) {
      const absolute = read(href, base, options)
      const expected = read(relative, base, options)
      expect(absolute.tree.children).toEqual(expected.tree.children)
      expect(absolute.diagnostics.map(entry => entry.code)).toEqual(expected.diagnostics.map(entry => entry.code))
    }
  })

  it('keeps a no-break space at the end of the fragment', () => {
    const notes = ['fn1', 'fn1\u00A0'].map((id) => `<li id="${id}"><p>${id.length}</p></li>`).join('')
    const keyOf = (href: string) => JSON.stringify(importDocument(`<html><head><base href="${PAGE}"></head><body>
<p>A<a href="${href}" role="doc-noteref">1</a></p><section role="doc-endnotes"><ol>${notes}</ol></section></body></html>`,
    { from: 'html' }).tree.children)
    expect(keyOf(`${PAGE}#fn1 \n`)).toBe(keyOf('#fn1'))
    expect(keyOf(`${PAGE}#fn1\u00A0`)).toBe(keyOf('#fn1\u00A0'))
    expect(keyOf(`${PAGE}#fn1\u00A0`)).not.toBe(keyOf(`${PAGE}#fn1`))
  })

  it.each([
    ['no base', `${PAGE}#fn1`, undefined],
    ['a relative base', `${PAGE}#fn1`, '/page'],
    ['another page', 'https://example.org/other#fn1', PAGE],
    ['another query', `${PAGE}?a#fn1`, PAGE],
  ])('keeps the address as the key: %s', (_name, href, base) => {
    expect(JSON.stringify(read(href, base).tree.children)).toContain(`{"type":"footnote_ref","key":"${href}"`)
  })
})
