// C2-M-063: a backlink of a note is dropped without a report, with the spaces before it, also where content follows it.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const BACK = '<a data-footnote-backref></a>'
const imported = (html: string): [string, string[]] => {
  const { source, diagnostics } = importDocument(html, { from: 'html' })
  return [source, diagnostics.map(({ code }) => code)]
}
const note = (body: string): string => `<section class=footnotes><ol><li id=x>${body}</li></ol></section>`

describe('the spaces before a backlink of a note', () => {
  it.each([
    ['in the item itself', `a ${BACK}b`, 'ab'],
    ['in a paragraph', `<p>a \t${BACK}b</p>`, 'ab'],
    ['before two backlinks', `<p>a ${BACK} ${BACK}b</p>`, 'ab'],
    ['before a space that follows', `<p>a ${BACK} b</p>`, 'a b'],
    ['in an element of the paragraph', `<p><em>a ${BACK}b</em></p>`, '/ab/'],
    ['in a paragraph that is not the last', `<p>a ${BACK}</p><p>b</p>`, 'a\n\n  b'],
  ])('go with it: %s', (_name, body, content) => {
    expect(imported(note(body))).toEqual([`[^x]: ${content}\n`, []])
  })

  it('stay before other content and in code', () => {
    expect(imported(note('<p>a <b>b</b></p>'))).toEqual(['[^x]: a *b*\n', []])
    expect(imported(note(`<p><code>a ${BACK}b</code></p>`))[0]).toContain('a b')
  })

  it('stay in raw HTML', () => {
    const raw = `<object>a ${BACK}b</object>`
    expect(importDocument(note(raw), { from: 'html', rawHtml: true }).source).toContain('<object>a <a data-footnote-backref="">')
  })

  it('stay outside a note', () => {
    expect(imported(`<p>a ${BACK}b</p>`)[0]).toBe('a b\n')
  })

  it('are dropped in linear work', () => {
    const body = `<p>${`a ${BACK}`.repeat(20_000)}</p>`
    expect(imported(note(body))[0]).toBe(`[^x]: ${'a'.repeat(20_000)}\n`)
  })
})
