import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

const cases = [
  '# Section 0\n\nalpha beta with **strong**, *emphasis*, `code` and a [link](https://example.com/0).\n',
  'Para 0 with [link 0](https://example.com/p/0) and [ref 0][r0].\n\n[r0]: https://example.org/r/0\n',
  'plain words and a [link](https://example.com).\n',
  '### User\n\nalpha beta, see `fn_0` and *note* this.\n',
  '## Section 0\n\nalpha beta gamma. delta epsilon with *strong*, _emphasis_, `code` and a [link](https://example.com/0).\n',
  'Para 0 with [link 0](https://example.com/p/0) and [ref 0][r0] then <https://auto.example/0> and alpha beta gamma delta epsilon.\n\n[r0]: https://example.org/r/0\n',
]

it.each(cases)('GFM direct prose import keeps the full route result for %j', (input) => {
  const direct = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(direct).toEqual(full)
})

it('falls back for constructs outside the direct subset', () => {
  for (const input of [
    'A [link](https://example.com/a?q=1) and **strong**.\n',
    'An ![image](https://example.com/a.png).\n',
    'A :name[link](https://example.com).\n',
  ]) expect(importDocument(input, { from: 'gfm' })).toEqual(importDocument(input, { from: 'gfm', constructs: false }))
})
