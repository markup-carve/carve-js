import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function djot(input: string): { source: string, messages: string[] } {
  const result = importDocument(input, { from: 'djot' })
  return { source: result.source, messages: result.diagnostics.map(entry => entry.message) }
}

describe('carve#7549: a Djot heading marked like a footnote section', () => {
  for (const level of [1, 2, 3, 4, 5, 6]) {
    it(`keeps a level ${level} heading with an id and its list`, () => {
      for (const [attributes, name] of [['.footnotes', 'class'], ['.a .footnotes .b', 'class'], ['role=doc-endnotes', 'role']]) {
        expect(djot(`{#notes ${attributes}}\n${'#'.repeat(level)} Notes\n\n1. x\n\npara\n`)).toEqual({
          source: `{#notes}\n${'='.repeat(level)} Notes\n\n. x\n\npara\n`,
          messages: [`Attribute ${name} of a section dropped`],
        })
      }
    })
  }

  it('keeps the class of a heading without an id', () => {
    expect(djot('{.footnotes}\n## Notes\n\n1. x\n')).toEqual({ source: '{.footnotes}\n== Notes\n\n. x\n', messages: [] })
  })

  it('keeps marked headings inside marked sections', () => {
    expect(djot('{#a .footnotes}\n# A\n\n1. x\n\n{#b role=doc-endnotes}\n## B\n\n***\n\n1. y\n').source)
      .toBe('{#a}\n= A\n\n. x\n\n{#b}\n== B\n\n***\n\n. y\n')
  })

  it('still reads the footnotes of the same document', () => {
    expect(djot('a[^1]\n\n{#notes .footnotes}\n# Notes\n\n1. x[^q]\n\n[^1]: one\n\n[^q]: two\n').source)
      .toBe('a[^1]\n\n{#notes}\n= Notes\n\n. x[^q]\n\n[^1]: one\n\n[^q]: two\n')
  })

  it('still reads a marked HTML section with a heading as footnotes (C2-M-061)', () => {
    const html = '<p>a<a href="#fn1" role="doc-noteref">1</a></p>'
      + '<section class="footnotes"><h2>Notes</h2><ol><li id="fn1"><p>one</p></li></ol></section>'
    expect(importDocument(html, { from: 'html' }).source).toBe('a[^1]\n\n[^1]: one\n')
  })
})
