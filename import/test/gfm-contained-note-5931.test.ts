import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `carve migrate --from markdown`.
const cases: [string, string][] = [
  ['> [^a]: note\n> more\n', '>\n\n[^a]: note\n  more\n'],
  ['> [^a]: note\nmore\n', '>\n\n[^a]: note\n  more\n'],
  ['- > [^a]: note\n  > more\n', '- >\n\n[^a]: note\n  more\n'],
  ['> > [^a]: note\n> >   more\n', '> >\n\n[^a]: note\n  more\n'],
  ['> - [^a]: *em\n>   dash*\n', '> - %%\n\n[^a]: /em\n  dash/\n'],
  ['1. [^a]: note\n   more\n', '. %%\n\n[^a]: note\n  more\n'],
  ['> [^a]: a\n> b\n\n> [^b]: c\n> d\n', '>\n\n>\n\n[^a]: a\n  b\n\n[^b]: c\n  d\n'],
  ['> [^a]: > q\n> > more\n', '> > more\n\n[^a]: > q\n'],
]

describe('carve-js#5931: GFM import keeps the continuation lines of a note in a quote or list item', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(expected)
  })

  // GFM puts the indented paragraph in the note; 0.1 read it as code in the quote.
  it('keeps an indented second paragraph in the note', () => {
    expect(importDocument('> [^a]: note\n>\n>     second\n', { from: 'gfm' }).source)
      .toBe('>\n\n[^a]: note\n\n  second\n')
  })
})
