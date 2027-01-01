// C2-M-064: a footnote section with blocks after it gives a `footnotes` directive at its place, also where those blocks come
// from a later footnote section.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const imported = (html: string): [string, string[]] => {
  const { source, diagnostics } = importDocument(html, { from: 'html' })
  return [source, diagnostics.map(({ code }) => code)]
}
const FIRST = '<section class=footnotes><ol><li id=x>a</ol></section>'
const PLACED = '::: footnotes\n\n:::\n'

describe('a footnote section in front of another one', () => {
  it.each([
    ['a text before its list', '<section class=footnotes>b<ol></ol></section>', `${PLACED}\nb\n`],
    ['a paragraph behind its list', '<section class=footnotes><ol></ol><p>b</p></section>', `${PLACED}\nb\n`],
    ['a break that a heading parts from its list', '<section class=footnotes><hr><h2>N</h2><ol></ol></section>', `${PLACED}\n***\n`],
  ])('is placed where that one holds %s', (_name, second, blocks) => {
    expect(imported(FIRST + second)).toEqual([`${blocks}\n[^x]: a\n`, []])
  })

  it('is placed where that one has a title or a label', () => {
    for (const name of ['admonition-title', 'div-label']) {
      const [source] = imported(`${FIRST}<section class=footnotes><p class=${name}>T</p><ol></ol></section>`)
      expect(source.startsWith(PLACED)).toBe(true)
      expect(source.split('T')).toHaveLength(2)
    }
  })

  it.each([
    ['notes', '<section class=footnotes>\n<ol><li id=y>b</ol>\n</section>', '[^x]: a\n\n[^y]: b\n'],
    ['the rule of a render', '<section class=footnotes><hr><ol></ol></section>', '[^x]: a\n'],
    ['a heading, which gives no node', '<section class=footnotes><h2>N</h2><ol></ol></section>', '[^x]: a\n'],
  ])('is not placed where that one holds only %s', (_name, second, source) => {
    expect(imported(FIRST + second)).toEqual([source, []])
  })

  it('reports a loss in the title of the later section once', () => {
    const title = '<p class=admonition-title>T<object></object></p>'
    const [, codes] = imported(`${FIRST}<section class=footnotes>${title}<ol></ol></section>`)
    const [, alone] = imported(`<section class=footnotes>${title}<ol></ol></section>`)
    expect(codes).toEqual(alone)
  })
})
