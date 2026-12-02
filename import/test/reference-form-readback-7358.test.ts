// carve#7358: a form carrier whose written form does not read back with its key is ignored (C2-H-186).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function run(html: string): { source: string, codes: string[], messages: string[] } {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code),
    messages: result.diagnostics.map(entry => entry.message) }
}

describe('C2-H-186: a collapsed or shortcut form that does not spell its key imports as a full reference', () => {
  for (const form of ['collapsed', 'shortcut']) {
    it(`an <a> whose text is not its key, with the ${form} carrier`, () => {
      const result = run(`<p>a <a data-carve-ref="u" data-carve-ref-${form} href="/u">x</a> b</p>`)
      expect(result.source).toBe('a [x][u] b\n\n[u]: /u\n')
      expect(result.codes).toEqual(['import-carrier-ignored'])
      expect(result.messages[0]).toContain(`data-carve-ref-${form}`)
    })

    it(`an <img> whose alt is not its key, with the ${form} carrier`, () => {
      const result = run(`<p>a <img data-carve-ref="u" data-carve-ref-${form} src="/u" alt="x"> b</p>`)
      expect(result.source).toBe('a ![x][u] b\n\n[u]: /u\n')
      expect(result.codes).toEqual(['import-carrier-ignored'])
    })
  }

  it('a line break inside a collapsed reference', () => {
    const result = run('<p>a <a data-carve-ref="u" data-carve-ref-collapsed href="/u"><br></a> b</p>')
    expect(result.source).toBe('a [\\\n][u] b\n\n[u]: /u\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('an empty element inside a collapsed reference', () => {
    const result = run('<p>a <a data-carve-ref="u" data-carve-ref-collapsed href="/u"><em></em></a> b</p>')
    expect(result.source).toBe('a [][u] b\n\n[u]: /u\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('a shortcut with no definition to resolve against', () => {
    const result = run('<p><a data-carve-ref="x" data-carve-ref-shortcut>x</a></p>')
    expect(result.source).toBe('[x][x]\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('a shortcut whose key only a heading resolves has no definition and imports as a full reference', () => {
    const result = run('<section id="Foo"><h1>Foo</h1><p><a href="#Foo" data-carve-ref="Foo" data-carve-ref-collapsed>Foo</a> '
      + 'and <a href="#Foo" data-carve-ref="Foo" data-carve-ref-shortcut>Foo</a></p></section>')
    expect(result.source).toBe('{#Foo}\n= Foo\n\n[Foo][] and [Foo][Foo]\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('a smart punctuation glyph spells another key', () => {
    const result = run('<p><a href="/u" data-carve-ref="a -- b" data-carve-ref-shortcut>a – b</a></p>')
    expect(result.source).toBe('[a – b][a -- b]\n\n[a -- b]: /u\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('a lone image that becomes a full reference is a block image', () => {
    const result = run('<blockquote><p><img data-carve-ref="u" data-carve-ref-shortcut src="/u" alt="x"></p></blockquote>')
    expect(result.source).toBe('> ![x][u]\n\n[u]: /u\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })

  it('a lone shortcut image in a list item stays an inline image (C2-B-197)', () => {
    const result = run('<ul><li><img data-carve-ref="u" data-carve-ref-shortcut src="/u" alt="u"></li></ul>')
    expect(result.source).toBe('- ![u]\n\n[u]: /u\n')
    expect(result.codes).toEqual([])
  })

  it('leaves a reference form of a source format to that format (carve readiness CC-2776)', () => {
    const result = importDocument('> [[b][k2] y][] and [z](u)', { from: 'djot' })
    expect(result.source).toBe('> [[b][k2] y][] and [z](u)\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['structure-unspellable', 'structure-unspellable', 'field-unspellable'])
  })

  it('keeps the form whose written text reads back as its key, though the HTML text differs', () => {
    const result = run('<p><a href="/u" data-carve-ref="*x*" data-carve-ref-collapsed><strong>x</strong></a></p>')
    expect(result.source).toBe('[*x*][]\n\n[*x*]: /u\n')
    expect(result.codes).toEqual([])
    expect(run('<p><a data-carve-ref="x" data-carve-ref-collapsed>x</a></p>').source).toBe('[x][]\n')
    expect(run('<p>a <img data-carve-ref="u" data-carve-ref-collapsed src="/u" alt="u"> b</p>').source)
      .toBe('a ![u][] b\n\n[u]: /u\n')
  })

  for (const [tag, mark] of [['strong', '*'], ['em', '/']] as const) {
    for (const form of ['collapsed', 'shortcut']) {
      it(`keeps a simple ${tag} label with the ${form} carrier`, () => {
        const html = `<p><a href="/u" data-carve-ref="${mark}r 1${mark}" data-carve-ref-${form}><${tag}>r 1</${tag}></a></p>`
        const result = run(html)
        expect(result.source).toBe(`[${mark}r 1${mark}]${form === 'collapsed' ? '[]' : ''}\n\n[${mark}r 1${mark}]: /u\n`)
        expect(result.codes).toEqual([])
      })
    }
  }

  it('still probes a simple wrapper when its source spelling does not match the key', () => {
    const result = run('<p><a href="/u" data-carve-ref="other" data-carve-ref-collapsed><strong>r 1</strong></a></p>')
    expect(result.source).toBe('[*r 1*][other]\n\n[other]: /u\n')
    expect(result.codes).toEqual(['import-carrier-ignored'])
  })
})
