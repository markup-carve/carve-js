import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const MARKS = [
  'role=doc-noteref', 'role=doc-backlink', 'role=doc-endnotes', 'role=doc-footnote', '.footnote-ref', '.footnoteRef',
  '.footnote-backref', '.footnote-back', '.footnotes', '.footnote', 'data-footnote-ref', 'data-footnote-backref',
]

function djot(input: string): { source: string, messages: string[] } {
  const result = importDocument(input, { from: 'djot' })
  return { source: result.source, messages: result.diagnostics.map(entry => entry.message) }
}

/** A Djot attribute always has a value; Carve writes an empty one bare. */
const written = (mark: string): string => mark.startsWith('data-') ? `${mark}=""` : mark

describe('carve#7561: Djot attributes that look like footnote markup', () => {
  for (const mark of MARKS) {
    it(`keeps links, spans and superscripts with ${mark}`, () => {
      const lines = [
        `a [x](#n){${mark}} b`, `a [1](#fn1){${mark}} b`, `[x](#n){${mark}}`, `a [x]{${mark}} b`,
        `a {^[x](#n)^}{${mark}} b`, `a {^[x](#n){${mark}}^} b`, `a {^q [x](#n) r^}{${mark}} b`,
      ]
      for (const line of lines) {
        const input = line.replace(`{${mark}}`, `{${written(mark)}}`)
        expect(djot(`${input}\n`)).toEqual({ source: `${line}\n`, messages: [] })
        expect(djot(`p[^1]\n\n${input}\n\n[^1]: one\n`)).toEqual({ source: `p[^1]\n\n${line}\n\n[^1]: one\n`, messages: [] })
      }
    })

    it(`keeps links in notes with ${mark}`, () => {
      for (const body of [`one [z](#y){${mark}}`, `[z](#y){${mark}}`, `one [z](#fnref1){${mark}} [w](#y){${mark}}`]) {
        expect(djot(`a[^1]\n\n[^1]: ${body.replaceAll(`{${mark}}`, `{${written(mark)}}`)}\n`))
          .toEqual({ source: `a[^1]\n\n[^1]: ${body}\n`, messages: [] })
      }
    })
  }

  it('reads the references and notes of the same document', () => {
    expect(djot('a[^1] [x](#n){role=doc-noteref}\n\n[^1]: one [z](#y){.footnote-backref}\n'))
      .toEqual({ source: 'a[^1] [x](#n){role=doc-noteref}\n\n[^1]: one [z](#y){.footnote-backref}\n', messages: [] })
  })

  it('keeps a link that spells the id and target of a reference', () => {
    expect(djot('[x](#fn1){#fnref1 role=doc-noteref}\n\na[^1]\n\n[^1]: one\n').source)
      .toBe('[x](#fn1){#fnref1 role=doc-noteref}\n\na[^1]\n\n[^1]: one\n')
  })

  it('keeps a note reference with a footnote class, an id or a superscript around it', () => {
    const texts = ['a[^1]{.footnote-backref} b', 'a[^1]{#x} b', 'a[^1]{#x .footnotes} b', 'a {^[^1]^} b', 'a {^[^1]^}{.footnote-ref} b']
    for (const text of texts) {
      expect(djot(`${text}\n\n[^1]: one\n`)).toEqual({ source: `${text}\n\n[^1]: one\n`, messages: [] })
    }
  })

  it('keeps a note reference id regardless of attribute key casing (carve-js#6207)', () => {
    for (const spelling of ['id', 'Id', 'ID']) {
      const input = `[x](u){ID=q} a[^1]{${spelling}=q}\n\n[^1]: one\n`
      expect(djot(input)).toEqual({ source: '[x](u){#q} a[^1]{#q}\n\n[^1]: one\n', messages: [] })
    }
  })

  it('uses the first differently cased id on a Djot note reference', () => {
    for (const pair of ['Id=a ID=b', 'ID=a Id=b', 'ID=a id=b', 'id=a ID=b']) {
      const input = `a[^1]{${pair}}\n\n[^1]: one\n`
      expect(djot(input)).toEqual({ source: 'a[^1]{#a}\n\n[^1]: one\n', messages: [] })
    }
  })

  it('keeps Markdown links with such attribute lists', () => {
    for (const from of ['gfm', 'markdown'] as const) {
      for (const mark of ['role=doc-noteref', 'role=doc-backlink', '.footnote-backref', 'data-footnote-ref=q', 'data-footnote-backref=q']) {
        const text = `a [x](#n){${mark}} b\n`
        expect(importDocument(text, { from, attributes: true }).source).toBe(text)
      }
    }
    const note = 'a[^1]{.footnote-backref}\n\n[^1]: one [z](#y){.footnote-backref}\n'
    expect(importDocument(note, { from: 'gfm', attributes: true }).source).toBe(note)
    // A list after the notes attaches to the section that holds them.
    expect(importDocument('a[^1]\n\n[^1]: one\n\n{.x}\n', { from: 'gfm', attributes: true }).source).toBe('a[^1]\n\n[^1]: one\n')
  })
})
