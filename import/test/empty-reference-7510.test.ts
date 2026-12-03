import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const read = (html: string) => {
  const { source, diagnostics } = importDocument(html, { from: 'html' })
  return { source, codes: diagnostics.map(({ code }) => code) }
}
const IGNORED = 'import-carrier-ignored'

describe('C2-H-185: a data-carve-ref that would define its key with an empty destination is ignored (carve#7510)', () => {
  it.each([
    ['<a href="" data-carve-ref="k">t</a>', '[t]()'],
    ['<a href=" " title="T" data-carve-ref="k">t</a>', '[t]( "T")'],
    ['<a href="" data-carve-ref="k" data-carve-ref-collapsed>k</a>', '[k]()'],
    ['<img src="" alt="t" data-carve-ref="k">', '![t]()'],
    ['<img src="" alt="k" data-carve-ref="k" data-carve-ref-shortcut>', '![k]()'],
  ])('%s', (html, source) => {
    expect(read(`<p>x ${html}</p>`)).toEqual({ source: `x ${source}\n`, codes: [IGNORED] })
  })

  it('reads the render of a reference whose destination is denied', () => {
    const html = render('[t][k] ![i][k] [k][]\n\n[k]: javascript:a\n', { roundtrip: true })
    expect(read(html)).toEqual({ source: '[t]() ![i]() [k]()\n', codes: [IGNORED, IGNORED, IGNORED] })
  })

  it('lets the next element with a destination define the key', () => {
    expect(read('<p><a href="" data-carve-ref="k">t</a> <a href="/o" data-carve-ref="k">u</a></p>'))
      .toEqual({ source: '[t]() [u][k]\n\n[k]: /o\n', codes: [IGNORED] })
  })

  it('keeps a reference without a destination attribute', () => {
    expect(read('<p>x <a data-carve-ref="k">t</a></p>')).toEqual({ source: 'x [t][k]\n', codes: [] })
  })
})

describe('C2-H-192: a later element of a key does not read its own destination', () => {
  it.each(['/v', '', '#v w'])('%j', (url) => {
    const first = '<a href="/u" data-carve-ref="r">a</a>'
    const { document, source, diagnostics } = importDocument(
      `<p>${first} <a href="${url}" data-carve-ref="r">b</a> <img src="${url}" alt="c" data-carve-ref="r"></p>`, { from: 'html' })
    expect({ source, diagnostics }).toEqual({ source: '[a][r] [b][r] ![c][r]\n\n[r]: /u\n', diagnostics: [] })
    expect(render(document)).toBe(render(source))
  })

  it('spells a fragment with a space in the definition and in each reference', () => {
    const { document, source } = importDocument(
      '<p><a href="#a b" data-carve-ref="k">a</a> <img src="/v" alt="b" data-carve-ref="k"></p>', { from: 'html' })
    expect(source).toBe('[a][k] ![b][k]\n\n[k]: #a%20b\n')
    expect(document.children[0]).toMatchObject({ children: [{ href: '#a%20b' }, {}, { src: '#a%20b' }] })
  })

  it('reads it where the carrier is ignored', () => {
    const links = ['/o', '/p'].map(url => `<a href="${url}" data-carve-ref="a[b">t</a>`).join(' ')
    expect(read(`<p>${links} <img src="/q" alt="z" data-carve-ref="a[b"></p>`).source).toBe('[t](/o) [t](/p) ![z](/q)\n')
  })
})
