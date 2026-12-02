// carve#7321: a note left with no block holds one paragraph with an empty braced comment (C2-M-063).
import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

function run(html: string): { source: string, codes: string[] } {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

describe('C2-M-063: an endnote whose only content is its backlink', () => {
  it.each([
    ['a[^1]\n\n[^1]: %% n\n', 'a[^1]\n\n[^1]: {%%}\n'],
    ['x ^[]\n', 'x [^1]\n\n[^1]: {%%}\n'],
    ['- a[^1]\n\n[^1]: %% n\n', '- a[^1]\n\n[^1]: {%%}\n'],
    ['a[^1] b[^2]\n\n[^1]: %% n\n\n[^2]: two\n', 'a[^1] b[^2]\n\n[^1]: {%%}\n\n[^2]: two\n'],
  ])('%j imports to a note that reads back and reaches a fixed point', (input, expected) => {
    const html = render(input)
    const first = run(html)
    expect(first.source).toBe(expected)
    expect(first.codes).toEqual([])
    expect(render(first.source)).toBe(html)
    expect(run(render(first.source)).source).toBe(expected)
  })

  it('keeps an inline note with no content under roundtrip', () => {
    expect(run(render('x ^[]\n', { roundtrip: true })).source).toBe('x ^[]\n')
  })

  it.each([
    '<p>a<a href="#fn1" role="doc-noteref">1</a></p><section role="doc-endnotes"><ol><li id="fn1"></li></ol></section>',
    '<p>a<a href="#fn1" role="doc-noteref">1</a></p><section role="doc-endnotes"><ol><li id="fn1"><p></p></li></ol></section>',
  ])('a note with no content: %s', html => {
    expect(run(html)).toEqual({ source: 'a[^1]\n\n[^1]: {%%}\n', codes: [] })
  })

  it('a note with content keeps it', () => {
    expect(run(render('a[^1]\n\n[^1]: n\n')).source).toBe('a[^1]\n\n[^1]: n\n')
  })
})
