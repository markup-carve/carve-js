import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

const cases = [
  '# Section 0\n\nalpha beta with **strong**, *emphasis*, `code` and a [link](https://example.com/0).\n',
  'Para 0 with [link 0](https://example.com/p/0) and [ref 0][r0].\n\n[r0]: https://example.org/r/0\n',
  'plain words and a [link](https://example.com).\n',
  '### User\n\nalpha beta, see `fn_0` and *note* this.\n',
  '## Section 0\n\nalpha beta gamma. delta epsilon with *strong*, _emphasis_, `code` and a [link](https://example.com/0).\n',
  '## Section 0\n\nalpha beta gamma. delta epsilon with *strong*, _emphasis_, `code` and a [link](https://example.com/0).\n\n',
  'Para 0 with [link 0](https://example.com/p/0) and [ref 0][r0] then <https://auto.example/0> and alpha beta gamma delta epsilon.\n\n[r0]: https://example.org/r/0\n',
  'Para 0 with [link 0](https://example.com/p/0) and [ref 0][r0] then <https://auto.example/0> and alpha beta gamma delta epsilon.\n\n[r0]: https://example.org/r/0\n\n',
  'Para 0 with [ref 0][r0].\n\n[r0]: https://example.org/r/0\n\nPara 1 with [ref 1][r1].\n\n[r1]: https://example.org/r/1\n\n',
  '[ref]: https://example.com\n\nhello\n',
]

it.each(cases)('GFM direct prose import keeps the full route result for %j', (input) => {
  const direct = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(direct).toEqual(full)
})

it('falls back for constructs outside the direct subset', () => {
  for (const input of [
    'hello\nworld\n',
    '    code\n',
    '1. foo\n',
    'www.example.com\n',
    '[x][ID]\n\n[id]: https://a.com\n',
    '[x][ID]\n\n[ID]: https://a.com\n',
    '[x][id]\n\n[id]: https://a.com\n\n[id]: https://b.com\n',
    ' hello\n',
    'hello \n',
    '   \n',
    '#                  foo                     \n',
    '*_foo_*\n',
    '### foo  \n',
    'a...b\n',
    'a. hello\n',
    'a!`foo`\n',
    '. *x*\n',
    '1.\n',
    'iv. foo\n',
    '*x*_world_\n',
    '**x****world**\n',
    '`a``b`\n',
    'A [link](https://example.com/a?q=1) and **strong**.\n',
    'An ![image](https://example.com/a.png).\n',
    'A :name[link](https://example.com).\n',
  ]) expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
})
