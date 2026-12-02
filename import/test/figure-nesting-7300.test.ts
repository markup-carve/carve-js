import { describe, expect, it } from 'vitest'
import { parse } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value,
  (key, entry: unknown) => key === 'pos' || key === 'segments' || key === 'srcByteLength' ? undefined : entry))

function imported(html: string): { source: string, codes: string[] } {
  const result = importDocument(html, { from: 'html' })
  expect(strip(parse(result.source).children)).toEqual(strip(result.document.children))
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

const panel = (src: string, cap?: string): string => {
  const caption = cap === undefined ? '' : `<figcaption>${cap}</figcaption>`
  return `<figure class="carve-figure-panel"><img src="${src}" alt="${src.replace(/\.png$/u, '')}">${caption}</figure>`
}

describe('C2-M-043: a figure around one figure group collapses into it (carve#7300)', () => {
  it.each([
    ['H6', '<figure><figure><p>x</p></figure><figcaption>z</figcaption></figure>', '::: figure\nx\n:::\n^ z\n'],
    ['H11', '<figure><figure><p>x</p><figcaption>y</figcaption></figure></figure>', '::: figure\nx\n:::\n^ y\n'],
    ['H12', '<figure id="o"><figure class="g"><p>x</p><p>w</p></figure><figcaption>z</figcaption></figure>',
      '{#o .g}\n::: figure\nx\n\nw\n:::\n^ z\n'],
    ['H15', `<figure class="wide"><figure class="carve-figure-group">${panel('a.png', 'a')}<figcaption>G</figcaption></figure></figure>`,
      '{.wide}\n::: figure\n![a](a.png)\n^ a\n:::\n^ G\n'],
    ['three wrappers', '<figure class="a"><figure class="b"><figure><p>x</p><figcaption>y</figcaption></figure></figure></figure>',
      '{.a .b}\n::: figure\nx\n:::\n^ y\n'],
  ])('%s', (_name, html, source) => {
    expect(imported(html)).toEqual({ source, codes: [] })
  })

  it('reports the figure id the group id replaces', () => {
    const result = imported('<figure id="o"><figure id="i"><p>x</p></figure></figure>')
    expect(result).toEqual({ source: '{#i}\n::: figure\nx\n:::\n', codes: ['import-attribute-dropped'] })
  })

  it('keeps a group whose caption is taken as a group around the captioned group, repaired', () => {
    const result = imported('<figure><figure><p>x</p><figcaption>y</figcaption></figure><figcaption>z</figcaption></figure>')
    expect(result).toEqual({ source: ':::: figure\n{.figure}\n:::\nx\n\ny\n:::\n::::\n^ z\n', codes: ['import-structure-repaired'] })
  })
})

describe('C2-M-118: a figure group inside a figure group is the div source reads (carve#7300)', () => {
  it('H7: Carve group markup nested in itself', () => {
    const html = `<figure class="carve-figure-group"><figure class="carve-figure-group">${panel('a.png', 'a')}`
      + '<figcaption>inner</figcaption></figure><figcaption>outer</figcaption></figure>'
    expect(imported(html)).toEqual({ source: ':::: figure\n{.figure}\n:::\n![a](a.png)\n^ a\n\ninner\n:::\n::::\n^ outer\n',
      codes: ['import-structure-repaired'] })
  })

  it('H13: a WordPress gallery whose first image is linked', () => {
    const html = '<figure class="wp-block-gallery"><figure class="wp-block-image"><a href="a.jpg"><img src="a.jpg" alt="a"></a></figure>'
      + '<figure class="wp-block-image"><img src="b.jpg" alt="b"><figcaption>B</figcaption></figure>'
      + '<figcaption>Gallery</figcaption></figure>'
    const source = '{.wp-block-gallery}\n:::: figure\n{.figure .wp-block-image}\n:::\n[![a](a.jpg)](a.jpg)\n:::\n\n'
      + '{.wp-block-image}\n![b](b.jpg)\n^ B\n::::\n^ Gallery\n'
    expect(imported(html)).toEqual({ source, codes: ['import-structure-repaired'] })
  })

  it('a group inside a quote of a group', () => {
    const html = `<figure class="carve-figure-group">${panel('a.png', 'a')}<blockquote><figure><p>x</p><figcaption>y</figcaption></figure>`
      + '</blockquote><figcaption>G</figcaption></figure>'
    expect(imported(html)).toEqual({ source: ':::: figure\n![a](a.png)\n^ a\n\n> {.figure}\n> :::\n> x\n>\n> y\n> :::\n::::\n^ G\n',
      codes: ['import-structure-repaired'] })
  })

  it('reports the repairs in source order', () => {
    const html = '<figure><figure><figure><p>a</p><figcaption>b</figcaption></figure><p>c</p></figure>'
      + '<figure><p>d</p><figcaption>e</figcaption></figure><figcaption>f</figcaption></figure>'
    const offsets = importDocument(html, { from: 'html' }).diagnostics.map(entry => entry.range?.startOffset)
    expect(offsets).toEqual([8, 16, 84])
  })

  it('groups at every depth, each reported once', () => {
    const html = '<figure><figure><p>x</p><figcaption>y</figcaption></figure><figure><figure><p>u</p><figcaption>v</figcaption></figure>'
      + '<p>w</p></figure><figcaption>z</figcaption></figure>'
    const result = imported(html)
    expect(result.codes).toEqual(['import-structure-repaired', 'import-structure-repaired', 'import-structure-repaired'])
    expect(result.source).toBe('::::: figure\n{.figure}\n:::\nx\n\ny\n:::\n\n{.figure}\n::::\n{.figure}\n:::\nu\n\nv\n:::\n\n'
      + 'w\n::::\n:::::\n^ z\n')
  })

  it('the div keeps the id, the classes after figure and the lang of the group', () => {
    const html = `<figure class="carve-figure-group"><figure id="n" class="carve-figure-group k" lang="de">${panel('a.png')}`
      + '<figcaption>in</figcaption></figure><p>p</p><figcaption>out</figcaption></figure>'
    const result = importDocument(html, { from: 'html' })
    expect(strip(result.document.children[0])).toMatchObject({ type: 'figure_group', children: [
      { type: 'div', attrs: { id: 'n', classes: ['figure', 'k'] }, lang: 'de' }, { type: 'paragraph' }] })
  })

  it('a group that a wrapper collapses into is still reported when it is repaired', () => {
    expect(imported('<figure class="carve-figure-group"><figure><figure><p>x</p></figure></figure></figure>'))
      .toEqual({ source: ':::: figure\n{.figure}\n:::\nx\n:::\n::::\n', codes: ['import-structure-repaired'] })
  })

  it('a group inside no group is unchanged', () => {
    expect(imported(`<figure class="carve-figure-group">${panel('a.png', 'a')}${panel('b.png', 'b')}<figcaption>G</figcaption></figure>`))
      .toEqual({ source: '::: figure\n![a](a.png)\n^ a\n\n![b](b.png)\n^ b\n:::\n^ G\n', codes: [] })
  })
})
