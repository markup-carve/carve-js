import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string, from: 'markdown' | 'gfm'): string => render(importDocument(input, { from }).source)

// carve#7185, CommonMark 0.31.2 §6.3: a parenthesized title holds `(` only escaped (carve-js 0.1.17, carve-php 0.1.18).
describe.each(['markdown', 'gfm'] as const)('%s import refuses an unescaped ( in a parenthesized title', from => {
  it.each([
    ['[a](b (c(d)))\n', '<p>[a](b (c(d)))</p>'],
    ['![a](b (c(d)))\n', '<p>![a](b (c(d)))</p>'],
    ['x [a](b (c(d)) y\n', '<p>x [a](b (c(d)) y</p>'],
    ['[a](b (c\nd(e)))\n', '<p>[a](b (c\nd(e)))</p>'],
    ['[a]: /u\n\n[a](b (c(d)))\n', '<p><a href="/u">a</a>(b (c(d)))</p>'],
    ['[r]: /u (t(x)\n\n[r]\n', '<p>[r]: /u (t(x)</p>\n<p>[r]</p>'],
    ['[r]: /u\n(t(x)\n\n[r]\n', '<p>(t(x)</p>\n<p><a href="/u">r</a></p>'],
  ])('%j', (input, expected) => {
    expect(html(input, from)).toBe(expected)
  })

  it('keeps an escaped ( and a quoted title holding (', () => {
    expect(html('[a](b (c\\(d))\n', from)).toBe('<p><a href="b" title="c(d">a</a></p>')
    expect(html('[a](b "c(d")\n', from)).toBe('<p><a href="b" title="c(d">a</a></p>')
    expect(html('[r]: /u (t\\(x)\n\n[r]\n', from)).toBe('<p><a href="/u" title="t(x">r</a></p>')
  })
})
