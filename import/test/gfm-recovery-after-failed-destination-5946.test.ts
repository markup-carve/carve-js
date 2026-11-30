import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5946: destination recovery ends where 0.1.17 ends a destination', () => {
  it('ends a destination at a space after a backslash, so the next link on the line recovers', () => {
    const source = fromGfm('![a]((\\ "t")[b](c( "u")\n')
    expect(source).toBe('![a](\\(\\\\ "t")[b](c\\( "u")\n')
    expect(render(source)).toBe('<p><img src="(\\" alt="a" title="t"><a href="c(" title="u">b</a></p>')
    expect(fromGfm('[b](c(\\ "u")\n')).toBe('[b](c\\(\\\\ "u")\n')
    expect(fromGfm('[a](\\\n[b](c( "u")\n')).toBe('[a](\\\n[b](c\\( "u")\n')
  })

  it('still reads an escaped punctuation character as part of the destination', () => {
    expect(fromGfm('[a](x\\( "t")\n')).toBe('[a](x\\( "t")\n')
    expect(fromGfm('[a](x(\\a "t")\n')).toBe('[a](x\\(\\a "t")\n')
  })

  it('lets an unclosed angle destination hide no later link', () => {
    expect(fromGfm('[a](<x[b](c( "u")\n')).toBe('[a](<x[b](c\\( "u")\n')
    expect(fromGfm('[a](<[b](c( "u")>)\n')).toBe('[a]([b]\\(c(%20"u"))\n')
    expect(render(fromGfm('[a](<x [b](c( "u")>x)\n'))).toBe('<p>[a](&lt;x <a href="c(" title="u">b</a>&gt;x)</p>')
    expect(render(fromGfm('[a](<x [b](c( "u")>"t")\n'))).toBe('<p>[a](&lt;x <a href="c(" title="u">b</a>&gt;"t")</p>')
    expect(render(fromGfm('[a](<x [b](c( "u")> "t"\n'))).toBe('<p>[a](&lt;x <a href="c(" title="u">b</a>&gt; "t"</p>')
  })
})
