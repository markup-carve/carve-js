import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string) => importDocument(input, { from: 'html' })

describe('carve#7454: an HTML span keeps its edge whitespace at a block edge', () => {
  it.each([
    ['<p><span class="c"> a</span></p>', '[ a]{.c}\n'],
    ['<p>x <span class="c">a </span></p>', 'x [a ]{.c}\n'],
    ['<p><span class="c">a <em>b </em></span></p>', '[a {/b /}]{.c}\n'],
    ['<h1><span class="c"> a</span></h1>', '= [ a]{.c}\n'],
    ['<table><tr><td><span class="c"> a </span></td></tr></table>', '| [ a ]{.c} |\n'],
  ])('%s', (input, source) => {
    const result = html(input)
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })

  it('trims the block edge beside a span, and the fallback span of a denied image inside one', () => {
    expect(html('<p> <span class="c"> a</span> </p>').source).toBe('[ a]{.c}\n')
    expect(html('<p><span class="c"><img src="javascript:x" alt="\na" title="t"></span></p>').source)
      .toBe('[[a]{title=t}]{.c}\n')
  })

  it('keeps a break at the edge of a span as at the edge of `<em>`', () => {
    for (const text of ['a<br>', '\na', 'a\n']) {
      const span = html(`<p><span class="c">${text}</span></p>`)
      const em = html(`<p><em>${text}</em></p>`)
      expect(span.source.replace(/^\[|\]\{\.c\}$/gmu, ''), text).toBe(em.source.replace(/^\{\/|\/\}$/gmu, ''))
      expect(span.diagnostics, text).toEqual(em.diagnostics)
    }
  })

  it('reads back 1,000 rendered span sources', () => {
    const inner = [' a', 'a ', ' a ', '  a  ', ' a b ', ' 1 ', ' `c` ', ' [ d ]{.e} ', ' /e/ ', '[a ](/u)']
    const attrs = ['{.c}', '{#i}', '{k=v}', '{.c .d}']
    const place = [(s: string) => s, (s: string) => `x ${s}`, (s: string) => `${s} y`, (s: string) => `${s}${s.replace('#i', '#j')}`,
      (s: string) => `x ${s} y`]
    const wrap = [(s: string) => s, (s: string) => `- ${s}`, (s: string) => `> ${s}`, (s: string) => `. ${s}`, (s: string) => `| ${s} |`]
    for (let index = 0; index < 1000; index++) {
      const span = `[${inner[index % 10]!}]${attrs[Math.floor(index / 10) % 4]!}`
      const source = `${wrap[Math.floor(index / 40) % 5]!(place[Math.floor(index / 200) % 5]!(span))}\n`
      const result = html(render(source))
      expect(result.source, source).toBe(source)
      expect(result.diagnostics, source).toEqual([])
    }
  })
})
