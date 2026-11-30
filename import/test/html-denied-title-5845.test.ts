import { describe, expect, it } from 'vitest'
import { parse, render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

// Port of carve-js 0.1.17 test/an-import-writes-no-denied-destination.test.ts:83.
describe('carve-js#5845: a link or image that falls back to a span keeps its title (C2-M-051)', () => {
  it('keeps the title of a denied link', () => {
    const result = html('<p><a href="javascript:x" title="tip">t</a></p>')
    expect(result).toEqual({ source: '[t]{title=tip}\n', codes: ['import-destination-denied'] })
    expect(render(parse(result.source))).toBe('<p><span title="tip">t</span></p>')
  })

  it('keeps the title in its place among the other attributes', () => {
    expect(html('<p><a class="c" href="javascript:x" title="tip" data-x="z">t</a></p>').source)
      .toBe('[t]{.c title=tip data-x=z}\n')
  })

  it('keeps the title of a link with no href', () => {
    expect(html('<p><a title="tip">t</a></p>')).toEqual({ source: '[t]{title=tip}\n', codes: [] })
  })

  it('keeps the title and an allowed longdesc of a denied image', () => {
    expect(html('<p><img src="javascript:x" alt="a" title="tip"></p>').source).toBe('[a]{title=tip}\n')
    expect(html('<p><img src="javascript:x" alt="a" longdesc="https://e.com/d"></p>').source)
      .toBe('[a]{longdesc=https://e.com/d}\n')
  })

  it('keeps the language of the element on the span', () => {
    expect(html('<p><a href="javascript:x" lang="de" title="tip">t</a></p>').source).toBe('[t]{:de title=tip}\n')
    expect(html('<p><img src="javascript:x" alt="a" lang="de"></p>').source).toBe('[a]{:de}\n')
  })

  it('still reads the title of an allowed link as its tooltip', () => {
    expect(html('<p><a href="https://e.com/" title="tip">t</a></p>').source).toBe('[t](https://e.com/ "tip")\n')
  })
})
