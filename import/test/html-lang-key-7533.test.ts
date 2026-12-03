import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { parse, render } from '../../src/index.ts'

const html = (input: string) => importDocument(input, { from: 'html' })

describe('carve#7533: a lang that is no language tag', () => {
  it('is the ordinary key lang', () => {
    const result = html('<p>x <span lang="en_US">t</span></p>\n<p lang="en_US">y</p>')
    expect(result.source).toBe('x [t]{lang=en_US}\n\n{lang=en_US}\ny\n')
    expect(result.diagnostics).toEqual([])
  })

  it.each(['de', 'de-CH-1996', '', '12'])('%j stays the language part', tag => {
    expect(html(`<p lang="${tag}">y</p>`).source).toBe(`{:${tag}}\ny\n`)
  })

  it.each(['en_US', 'en.US', 'en:US', 'en--US', '-en', 'en-', '日本', ' en', 'a b', 'x}y', 'a&quot;b'])('%j reads back', value => {
    const result = html(`<p id="i" lang="${value}" title="t">y</p>`)
    expect(result.diagnostics).toEqual([])
    expect(render(parse(result.source))).toBe(render(result.document))
    expect(render(result.document)).toContain(`lang="${value}"`)
  })

  it.each([['de', 'en_US'], ['en_US', 'de'], ['en_US', 'fr_FR'], ['fr', 'de']])(
    'the language of a block replaces that of its figure: %s, %s', (outer, inner) => {
      const result = html(`<figure lang="${outer}"><blockquote lang="${inner}"><p>x</p></blockquote><figcaption>c</figcaption></figure>`)
      expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-attribute-dropped'])
      expect(render(parse(result.source))).toContain(`lang="${inner}"`)
      expect(render(parse(result.source))).not.toContain(`lang="${outer}"`)
    })

  it('a figure keeps its language beside a block without one', () => {
    const result = html('<figure lang="en_US"><blockquote><p>x</p></blockquote><figcaption>c</figcaption></figure>')
    expect(result.source).toContain('{lang=en_US}')
    expect(result.diagnostics).toEqual([])
  })
})
