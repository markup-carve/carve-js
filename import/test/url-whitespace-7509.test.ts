import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const read = (html: string, from: 'html' | 'bbcode' = 'html') => {
  const { source, diagnostics } = importDocument(html, { from })
  return { source, codes: diagnostics.map(({ code }) => code) }
}
const HINT = 'import-whitespace-normalized'

describe('C2-M-050: whitespace in an HTML destination is spelled, not refused (carve#7509)', () => {
  it.each([
    ['my pic.png', 'my%20pic.png'], ['a  b', 'a%20%20b'], ['a\tb', 'a%09b'], ['a\nb', 'a%0Ab'], ['a&#13;b', 'a%0Db'],
    [' /u ', '/u'], ['\n  /u\n', '/u'], ['  ', ''], ['a b', 'a b'], [' a', ' a'],
  ])('%j is written %j', (value, url) => {
    expect(read(`<p>x <a href="${value}">t</a></p>`)).toEqual({ source: `x [t](${url})\n`, codes: [] })
    expect(read(`<p>x <img src="${value}" alt="t"></p>`)).toEqual({ source: `x ![t](${url})\n`, codes: [] })
    expect(read(`<figure><img src="${value}" alt="t"><figcaption>c</figcaption></figure>`))
      .toEqual({ source: `![t](${url})\n^ c\n`, codes: [] })
  })

  it('still denies a scheme that whitespace hides', () => {
    expect(read('<p>x <a href=" java\nscript:x">t</a></p>')).toEqual({ source: 'x t\n', codes: ['import-destination-denied'] })
  })

  it('spells a BBCode destination', () => {
    expect(read('[url=a b]t[/url]', 'bbcode')).toEqual({ source: '[t](a%20b)\n', codes: [] })
  })

  it('ignores an autolink carrier whose destination holds whitespace', () => {
    expect(read('<p><a href="/o b" data-carve-autolink>/o b</a></p>'))
      .toEqual({ source: '[/o b](/o%20b)\n', codes: ['import-carrier-ignored'] })
  })

  it('keeps a reference to a heading whose id holds a space (C2-H-198)', () => {
    const source = '{id="a b"}\n= Kay\n\n[t][Kay] [Kay][]\n'
    expect(read(render(source, { roundtrip: true }))).toEqual({ source, codes: [] })
    const other = '<h1 id="a b">Kay</h1><p><a href="#a c" data-carve-ref="Kay">t</a></p>'
    expect(read(other)).toEqual({ source: '{id="a b"}\n= Kay\n\n[t][Kay]\n\n[Kay]: #a%20c\n', codes: [] })
    expect(read('<p><a href="#a c" data-carve-ref="a[b">t</a></p>').source).toBe('[t](#a%20c)\n')
  })
})

describe('C2-M-050: a line break in the title of an HTML link or image is a space (carve#7509)', () => {
  it.each([['a\nb', 'a b'], ['a\r\nb', 'a b'], ['a&#13;b', 'a b'], ['a\n\n b', 'a   b'], ['a\tb', 'a\tb']])('%j', (value, title) => {
    const codes = value === 'a\tb' ? [] : [HINT]
    expect(read(`<p>x <a href="/o" title="${value}">t</a></p>`)).toEqual({ source: `x [t](/o "${title}")\n`, codes })
    expect(read(`<p>x <img src="/o" alt="t" title="${value}"></p>`)).toEqual({ source: `x ![t](/o "${title}")\n`, codes })
    expect(read(`<p>x <a href="/o" title="${value}" data-carve-ref="k">t</a></p>`))
      .toEqual({ source: `x [t][k]\n\n[k]: /o "${title}"\n`, codes })
  })

  it('reports a title once where the element is read twice', () => {
    expect(read('<p><a href="/o" title="a\nb" data-carve-ref="a[b">t</a></p>'))
      .toEqual({ source: '[t](/o "a b")\n', codes: [HINT, 'import-carrier-ignored'] })
  })
})

it('reads back each destination and title as the imported tree', () => {
  const parts = ['a', ' ', '\t', '\n', '&#13;', ' ', '(', '#', '%20', '&quot;']
  for (const first of parts) for (const second of parts) for (const third of parts) {
    const value = first + second + third
    for (const html of [`<p>x <a href="${value}">t</a></p>`, `<p>x <img src="${value}" alt="t"></p>`,
      `<p>x <a href="/o" title="${value}">t</a></p>`]) {
      const { document, source, diagnostics } = importDocument(html, { from: 'html' })
      expect(diagnostics.filter(({ code }) => code !== HINT), html).toEqual([])
      expect(render(source), html).toBe(render(document))
    }
  }
})
