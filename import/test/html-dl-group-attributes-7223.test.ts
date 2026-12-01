import { describe, expect, it } from 'vitest'
import { parse, render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

describe('carve#7223: definition-list group attributes', () => {
  it('reports the dropped class at the wrapper without changing the source or render', () => {
    const input = '<dl><div class="row"><dt>Term</dt><dd>Definition</dd></div></dl>'
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toBe(':: Term\n: Definition\n')
    expect(render(parse(result.source))).toBe('<dl>\n  <dt>Term</dt>\n  <dd>Definition</dd>\n</dl>')
    expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'import-attribute-dropped', foreignType: 'div',
      range: { startOffset: 4, endOffset: input.indexOf('</div>') + 6 } })])
    expect(importDocument('<dl><div><dt>Term</dt><dd>Definition</dd></div></dl>', { from: 'html' }).diagnostics).toEqual([])
  })

  it('reports every authored attribute once, alongside the existing invalid-attribute audit', () => {
    const result = importDocument('<dl><div id="g" style="color:red" lang="de" dir="rtl" x:y="1">'
      + '<dt>T</dt><dd>D</dd></div></dl>', { from: 'html' })
    expect(result.source).toBe(':: T\n: D\n')
    expect(result.diagnostics.map(({ code, foreignType }) => [code, foreignType])).toEqual(Array.from({ length: 5 },
      () => ['import-attribute-dropped', 'div']))
  })
})
