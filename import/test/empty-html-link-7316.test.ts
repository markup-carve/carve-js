import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const importHtml = (html: string) => importDocument(html, { from: 'html' })

describe('C2-M-050 and C2-M-069: spellable empty links (carve#7316)', () => {
  it('keeps an empty link between text without a diagnostic', () => {
    const result = importHtml('<p>a <a href="/u"></a> b</p>')
    expect(result.source).toBe('a [](/u) b\n')
    expect(result.document.children).toEqual([{ type: 'paragraph', children: [
      { type: 'text', value: 'a ' }, { type: 'link', href: '/u', children: [] }, { type: 'text', value: ' b' },
    ] }])
    expect(result.diagnostics).toEqual([])
  })

  it('keeps an empty destination link as a heading child', () => {
    const result = importHtml('<h1><a href=""></a></h1>')
    expect(result.source).toBe('= []()\n')
    expect(result.document.children).toEqual([{ type: 'heading', level: 1,
      children: [{ type: 'link', href: '', children: [] }] }])
    expect(result.diagnostics).toEqual([])
  })

  it('keeps an attribute-only link and reports no lost attribute', () => {
    const result = importHtml('<p>a<a href="/u" class="c"></a>b</p>')
    expect(result.source).toBe('a[](/u){.c}b\n')
    expect(result.diagnostics).toEqual([])
  })

  it('still unwraps an anchor without href', () => {
    const result = importHtml('<p>a <a></a> b</p>')
    expect(result.source).toBe('a  b\n')
    expect(result.diagnostics).toEqual([])
  })
})
