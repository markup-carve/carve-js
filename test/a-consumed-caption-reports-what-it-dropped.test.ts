// Port of the 0.1.17 test of the same name (carve-js#1332, carve-js#5813). 0.1 reported `attribute-dropped`
// at an HTML XPath; 0.2 reports through C2-M-080/C2-M-081: an event handler is dropped at import with an
// input range (C2-M-054), and a kept id, class, lang or dir lives on the caption node and is reported by the writer.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

type Loss = { code: string; message: string; foreignType?: string; path?: string; range?: unknown }

function captionLosses(html: string): { source: string; losses: Loss[] } {
  const imported = importDocument(html, { from: 'html' })
  const losses = (imported.diagnostics as Loss[]).filter(
    (entry) =>
      (entry.code === 'import-attribute-dropped' && /^(fig)?caption$/.test(entry.foreignType ?? '')) ||
      (entry.code === 'field-unspellable' && /\/caption\/(attrs|lang|dir)$/.test(entry.path ?? '')),
  )
  return { source: imported.source, losses }
}

const handler = { code: 'import-attribute-dropped', message: 'Attribute onclick dropped: an event handler' }

describe('an element consumed for its children reports its own attributes', () => {
  const cases: Array<[string, string, Partial<Loss>]> = [
    ['a figcaption event handler',
      '<figure><img src="i.png"><figcaption onclick="x()">c</figcaption></figure>',
      { ...handler, foreignType: 'figcaption' }],
    ['a figcaption id and class',
      '<figure><img src="i.png"><figcaption id="cap" class="c">c</figcaption></figure>',
      { code: 'field-unspellable', path: '/children/0/caption/attrs' }],
    ['a table caption event handler',
      '<table><caption onclick="x()">c</caption><tr><td>a</td></tr></table>',
      { ...handler, foreignType: 'caption' }],
    ['a table caption id and class',
      '<table><caption id="tc" class="k">c</caption><tr><td>a</td></tr></table>',
      { code: 'field-unspellable', path: '/children/0/caption/attrs' }],
    ["a composite figure group's own caption",
      '<figure class="carve-figure-group"><div class="carve-figure-panels">' +
        '<figure class="carve-figure-panel"><img src="a.png"><figcaption>p</figcaption></figure>' +
        '</div><figcaption onclick="x()">g</figcaption></figure>',
      { ...handler, foreignType: 'figcaption' }],
    ['a figcaption from a figure-wrapped captioned table',
      '<figure><table><caption>t</caption><tr><td>a</td></tr></table>' +
        '<figcaption onclick="x()">c</figcaption></figure>',
      { ...handler, foreignType: 'figcaption' }],
    ['a figcaption id beside a captioned table',
      '<figure><table><caption>t</caption><tr><td>a</td></tr></table>' +
        '<figcaption id="q">c</figcaption></figure>',
      { code: 'field-unspellable', path: '/children/0/caption/attrs' }],
    ['a figcaption lang',
      '<figure><img src="i.png"><figcaption lang="fr">c</figcaption></figure>',
      { code: 'field-unspellable', path: '/children/0/caption/lang' }],
    ['a table caption dir',
      '<table><caption dir="rtl">c</caption><tr><td>a</td></tr></table>',
      { code: 'field-unspellable', path: '/children/0/caption/dir' }],
  ]

  for (const [label, html, loss] of cases) {
    it(`says so when it drops ${label}`, () => {
      const { source, losses } = captionLosses(html)
      expect(losses).toEqual([expect.objectContaining(loss)])
      expect(source).not.toMatch(/onclick|#cap|#tc|#q|\.c\b|\.k\b|:fr|rtl/)
    })
  }

  it('gives an import-time drop an input range', () => {
    const html = '<figure><img src="i.png"><figcaption onclick="x()">c</figcaption></figure>'
    const [loss] = captionLosses(html).losses
    expect(loss?.range).toEqual({ startOffset: 25, endOffset: 65 })
  })

  it('still drops the attribute it reports', () => {
    const { source } = captionLosses('<figure><img src="i.png"><figcaption onclick="x()">c</figcaption></figure>')
    expect(source).toBe('![](i.png)\n^ c\n')
  })

  it('reports nothing for a caption that carries nothing', () => {
    expect(captionLosses('<figure><img src="i.png"><figcaption>c</figcaption></figure>').losses).toEqual([])
    expect(captionLosses('<table><caption>c</caption><tr><td>a</td></tr></table>').losses).toEqual([])
  })
})
