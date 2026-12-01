import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const control = '\x07'

describe('carve#7212: cmark-gfm recovers a control-led HTTP literal', () => {
  it('imports the ruled pointy spelling and encodes the destination', () => {
    const source = importDocument(`<http://${control}>`, { from: 'gfm' }).source
    expect(source).toBe(`<[http://${control}>](http://%07>)\n`)
    expect(render(source)).toContain('href="http://%07&gt;"')
  })

  it('handles 560 variants across controls, scheme case, tails and containers', () => {
    const controls = [1, 2, 3, 7, 8, 14, 31]
    const schemes = ['http', 'https', 'HTTP', 'HTTPS']
    const tails = ['>', '>x', '>tail', '>1']
    const contexts = [
      (url: string) => `<${url}`,
      (url: string) => url,
      (url: string) => `> <${url}`,
      (url: string) => `- <${url}`,
      (url: string) => `before <${url} after`,
    ]
    let checked = 0
    for (const code of controls) for (const scheme of schemes) for (const tail of tails) for (const context of contexts) {
      const url = `${scheme}://${String.fromCharCode(code)}${tail}`
      const encoded = `${scheme}://%${code.toString(16).padStart(2, '0').toUpperCase()}${tail}`
      const source = importDocument(context(url), { from: 'gfm' }).source
      expect(source, JSON.stringify({ code, scheme, tail, context: checked % contexts.length }))
        .toContain(`[${url}](${encoded})`)
      checked++
    }
    expect(checked).toBe(560)
  })

  it('keeps code literal, and links in emphasis, nested containers and sibling text', () => {
    const url = `http://${control}>`
    const linked = `[${url}](http://%07>)`
    expect(importDocument(`\`<${url}\``, { from: 'gfm' }).source).toBe(`\`<${url}\`\n`)
    expect(importDocument(`*<${url}*`, { from: 'gfm' }).source).toBe(`/<${linked}/\n`)
    expect(importDocument(`> - <${url}`, { from: 'gfm' }).source).toContain(linked)
    expect(importDocument(`before <${url} after`, { from: 'gfm' }).source).toBe(`before <${linked} after\n`)
    expect(importDocument(`http://a${control}b`, { from: 'gfm' }).source)
      .toBe(`[http://a${control}b](http://a%07b)\n`)
  })

  it('respects unfinished link labels and trims a trailing character reference as a unit', () => {
    expect(importDocument(`[http://${control}](x)`, { from: 'gfm' }).source).toBe(`[http://${control}](x)\n`)
    expect(importDocument(`![http://${control}](x)`, { from: 'gfm' }).source).toBe(`![http://${control}](x)\n`)
    expect(importDocument(`http://${control}&copy;`, { from: 'gfm' }).source)
      .toBe(`[http://${control}](http://%07)©\n`)
    expect(importDocument(`http://${control}&x;`, { from: 'gfm' }).source)
      .toBe(`[http://${control}](http://%07)&x;\n`)
    expect(importDocument(`http://${control}&foo1;`, { from: 'gfm' }).source)
      .toBe(`[http://${control}&foo1](http://%07&foo1);\n`)
  })

  it('applies GFM host underscore validation before linking the path', () => {
    expect(importDocument(`http://${control}_foo`, { from: 'gfm' }).source).toBe(`http://${control}_foo\n`)
    expect(importDocument(`http://${control}_a.b`, { from: 'gfm' }).source).toBe(`http://${control}_a.b\n`)
    expect(importDocument(`http://${control}_a.b.c/x`, { from: 'gfm' }).source)
      .toBe(`[http://${control}_a.b.c/x](http://%07_a.b.c/x)\n`)
    expect(importDocument(`http://${control}-foo_foo`, { from: 'gfm' }).source)
      .toBe(`http://${control}-foo_foo\n`)
    expect(importDocument(`http://${control}\\._a`, { from: 'gfm' }).source)
      .toBe(`http://${control}._a\n`)
    for (const mark of ['$', '+', '=']) {
      expect(importDocument(`http://${control}${mark}foo_foo`, { from: 'gfm' }).source)
        .toBe(`[http://${control}${mark}foo_foo](http://%07${mark}foo_foo)\n`)
    }
  })
})
