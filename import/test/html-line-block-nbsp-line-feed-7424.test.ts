import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'

it('carve#7424: keeps a no-break space run before a line feed in a stanza with its hard break', () => {
  const result = importDocument(`${OPEN}<p>a&nbsp;&nbsp;\nb</p></div>`, { from: 'html' })
  expect(result.source).toBe('::: |\na  \\\nb\n:::\n')
  expect(result.diagnostics).toEqual([])
  expect(result.document.children[0]).toEqual({
    type: 'line_block',
    children: [
      { type: 'line', children: [{ type: 'text', value: 'a  ' }, { type: 'hard_break' }] },
      { type: 'line', children: [{ type: 'text', value: 'b' }] },
    ],
  })
})

it('keeps the end-of-stanza run dropped, as C2-W-151 writes it', () => {
  expect(importDocument(`${OPEN}<p>a&nbsp;&nbsp;</p></div>`, { from: 'html' }).source).toBe('::: |\na\n:::\n')
})

it('reads a line feed and a <br> after a no-break space run alike in 448 variants', () => {
  const heads = ['a', 'a b', '<em>e</em>', '<em>e&nbsp;&nbsp;</em>', 'x<br>a', '&nbsp;&nbsp;a', '<code>c</code>', 'a&nbsp;']
  const runs = ['&nbsp;&nbsp;', '&nbsp;&nbsp;&nbsp;', '&nbsp;', '  ']
  const tails = ['b', '<strong>b</strong>', 'b&nbsp;&nbsp;\nc', 'b<br>c', '&nbsp;&nbsp;b', '<!--c-->b', 'b\n']
  const wraps: [string, string][] = [['', ''], ['<blockquote>', '</blockquote>']]
  let count = 0
  for (const head of heads) for (const run of runs) for (const tail of tails) for (const [open, close] of wraps) {
    const html = (sep: string): string => `${open}${OPEN}<p>${head}${run}${sep}${tail}</p></div>${close}`
    const lineFeed = importDocument(html('\n'), { from: 'html' })
    expect(lineFeed.source, html('\n')).toBe(importDocument(html('<br>'), { from: 'html' }).source)
    expect(lineFeed.diagnostics.filter(entry => entry.code === 'structure-unspellable')).toEqual([])
    count++
  }
  expect(count).toBe(448)
})
