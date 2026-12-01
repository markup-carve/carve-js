import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromMarkdown = (input: string) => importDocument(input, { from: 'markdown' })

describe('carve#7258: CommonMark import keeps autolink and reference forms', () => {
  it('keeps an angle URI autolink as an autolink', () => {
    const result = fromMarkdown('<https://example.org/0>\n')
    expect(result.source).toBe('<https://example.org/0>\n')
    expect(result.diagnostics).toEqual([])
  })

  it('keeps a full reference and its definition', () => {
    const result = fromMarkdown('[x][k]\n\n[k]: /u\n')
    expect(result.source).toBe('[x][k]\n\n[k]: /u\n')
    expect(result.diagnostics).toEqual([])
  })

  it('matches the gfm route in siblings, quotes, lists, and for email autolinks', () => {
    for (const input of [
      'a <https://a.b/c> b [x][k] c\n\n[k]: /u\n',
      '> <https://a.b/c> [x][k]\n>\n> [k]: /u\n',
      '- <https://a.b/c>\n- [x][k]\n\n[k]: /u "T"\n',
      'mail <user@example.org> and [k][] and [k]\n\n[k]: /u\n',
      '![alt][i]\n\n[i]: /img.png\n',
    ]) expect(fromMarkdown(input).source).toBe(importDocument(input, { from: 'gfm' }).source)
  })

  it('keeps every empty title form', () => {
    for (const title of ['""', "''", '()']) expect(fromMarkdown(`[x](/u ${title})\n`).source).toBe('[x](/u "")\n')
  })

  it('reads labels as CommonMark, not GFM', () => {
    const source = fromMarkdown('[~~a~~][k]\n\n[k]: /u\n').source
    expect(source).toBe('[\\~\\~a~~][k]\n\n[k]: /u\n')
    expect(render(source)).toBe('<p><a href="/u">~~a~~</a></p>')
  })

  it('keeps a caret-labelled CommonMark reference inline, since `[^x]:` reads back as a note', () => {
    const source = fromMarkdown('see [x][^1] and [^1]\n\n[^1]: /f\n').source
    expect(source).toBe('see [x](/f) and [\\^1](/f)\n')
    expect(render(source)).toBe('<p>see <a href="/f">x</a> and <a href="/f">^1</a></p>')
  })
})
