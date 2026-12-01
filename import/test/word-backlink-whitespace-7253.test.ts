import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const word = (html: string) => importDocument(html, { from: 'html', adapter: 'word' })

describe('C2-M-106, C2-M-110: the space a removed backlink leaves at the start of its block is layout', () => {
  it('reports nothing for the reproduction', () => {
    const result = word('<div id="note"><p><a name="target" href="#ref">1</a> The note.</p></div>'
      + '<p>Body<a href="#target" name="ref" class="footnote-ref"><sup>1</sup></a> tail.</p>')
    expect(result.source).toBe('Body[^1] tail.\n\n[^1]: The note.\n')
    expect(result.diagnostics).toEqual([])
  })

  it.each([
    ['<a href="#r" id="n">1</a> N', 'N'],
    ['<sup><a href="#r" id="n">1</a></sup> N', 'N'],
    ['Before <a href="#r" id="n">1</a> after', 'Before  after'],
  ])('%s', (body, expected) => {
    const result = word(`<p>a<a href="#n" id="r">1</a></p><div><p>${body}</p></div>`)
    expect(result.source).toBe(`a[^1]\n\n[^1]: ${expected}\n`)
    expect(result.diagnostics).toEqual([])
  })

  it('keeps the space behind a backlink inside a span after prose', () => {
    const result = word('<p>a<a href="#n" id="r">1</a></p><div><p>Before <span><a href="#r" id="n">1</a> after</span></p></div>')
    expect(result.source).toBe('a[^1]\n\n[^1]: Before [ after]{}\n')
  })
})
