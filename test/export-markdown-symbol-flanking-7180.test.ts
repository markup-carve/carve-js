// carve#7180: cmark-gfm 0.29 counts only ASCII punctuation and Unicode P, so a symbol beside a run is a letter there.
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string): string => toMarkdown(parse(source)).output
const gfmHtmlOf = (markdown: string): string =>
  micromark(markdown, { allowDangerousHtml: true, extensions: [gfm()], htmlExtensions: [gfmHtml()] })

describe('a delimiter run beside a Unicode symbol', () => {
  it.each([
    ['a→*!b*', 'a→<strong>!b</strong>\n'],
    ['a😀*!b*', 'a😀<strong>!b</strong>\n'],
    ['*b!*→a', '<strong>b!</strong>→a\n'],
    ['a+*¿b«*→c', 'a+<strong>¿b«</strong>→c\n'],
    ['a±{~¿b中~}→c', 'a±<del>¿b中</del>→c\n'],
  ])('writes the HTML element where cmark-gfm does not flank: %s', (source, expected) => {
    expect(md(source)).toBe(expected)
  })

  it.each([
    ['a😀*→b*', 'a😀<strong>→b</strong>\n'],
    ['*b→*😀a', '<strong>b→</strong>😀a\n'],
  ])('writes the HTML element where micromark reads the astral symbol as a letter: %s', (source, expected) => {
    expect(md(source)).toBe(expected)
    expect(gfmHtmlOf(expected)).toContain('<strong>')
  })

  it.each([
    ['a→*b*', 'a→**b**\n'],
    ['a😀*b*', 'a😀**b**\n'],
    ['a—*!b*', 'a—**!b**\n'],
  ])('keeps the Markdown run where every reader flanks: %s', (source, expected) => {
    expect(md(source)).toBe(expected)
  })

  it('escapes underscores that pair for a CommonMark 0.31 reader past an astral symbol', () => {
    expect(md('x«_¿y→_🎉z')).toBe('x«\\_¿y→\\_🎉z\n')
  })
})
