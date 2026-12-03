// carve#7445: Carve reads a label that starts with `^` or `@` as no link label (C2-I-078), so its references stay inline.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const CASES: [name: string, input: string, source: string][] = [
  ['a shortcut reference', 'See[^my ref].\n\n[^my ref]: https://example.com\n', 'See[\\^my ref](https://example.com).\n'],
  ['a collapsed and a full reference', 'See [^my ref][] and [text][^my ref].\n\n[^my ref]: https://example.com\n',
    'See [\\^my ref](https://example.com) and [text](https://example.com).\n'],
  ['a line that is no definition', 'See[^my ref].\n\n[^my ref]: A longer note text.\n',
    'See\\[^my ref].\n\n\\[^my ref]: A longer note text.\n'],
  ['references in a table', '| [^a b] | [t][^a b] |\n|---|---|\n\n[^a b]: /u "T"\n',
    '|= [\\^a b](/u "T") |= [t](/u "T") |\n'],
  ['images', '![^a b] and ![t][^a b]\n\n[^a b]: /u\n', '![^a b](/u) and ![t](/u)\n'],
  ['a reference in a note', 'a[^n]\n\n[^n]: see [^a b]\n\n[^a b]: /u\n', 'a[^n]\n\n[^n]: see [\\^a b](/u)\n'],
  ['an unused definition', 'x\n\n[^a b]: /u\n', 'x\n'],
  ['an escaped caret', '[\\^x]\n\n[\\^x]: /u\n', '[\\^x](/u)\n'],
  ['the same text and destination under another label', '[^a b] and [^a b][ok]\n\n[^a b]: /u\n[ok]: /u\n',
    '[\\^a b](/u) and [\\^a b][ok]\n\n[ok]: /u\n'],
  ['an explicit empty title', '[^a b]\n\n[^a b]: /u ""\n', '[\\^a b](/u "")\n'],
  ['a mention label', 'Thanks [@bob] and [Al][@al].\n\n[@bob]: /bob\n[@al]: /al\n', 'Thanks [\\@bob](/bob) and [Al](/al).\n'],
]

describe('GFM references to a reserved label', () => {
  for (const [name, input, source] of CASES) {
    it(name, () => {
      expect(importDocument(input, { from: 'gfm' }).source).toBe(source)
    })
  }

  it('reads a CommonMark label without a space the same way', () => {
    expect(importDocument('[^a] [t][^a]\n\n[^a]: /u\n', { from: 'markdown' }).source).toBe('[\\^a](/u) [t](/u)\n')
  })
})
