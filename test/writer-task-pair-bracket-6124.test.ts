import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse, write } from '../src/index.ts'

// carve-js#6124: with a link definition the repair rounds write the item, and the pair at its start lost its backslash
// when another bracket followed it (C2-B-046).
const LEADS = ['- ', '. ', '> - ', '- - ', '- > - ', '- a\n- ']
const PAIRS = ['\\[x]', '\\[X]']
const TAILS = [' \\[ ] w', ' \\[z] w', ' \\[ ]', ' \\[] w', ' \\[w', ' [y] w', ' \\[ ]\\[ ] w', ' w']

describe('a task-shaped pair of item text before another bracket', () => {
  it('keeps its backslash under a link definition', () => {
    for (const lead of LEADS) for (const pair of PAIRS) for (const tail of TAILS) {
      const source = `${lead}${pair}${tail}\n\n[y]: /u\n`
      expect(write(parse(source, { positions: false }))).toBe(source)
    }
  })

  it('imports from GFM as text without a loss', () => {
    for (const source of ['- \\[x] \\[ ] w\n\n[y]: /u\n', '> - \\[x] \\[ ] w\n\n[y]: /u\n', '- - \\[x] [y] w\n\n[y]: /u\n']) {
      const result = importDocument(source, { from: 'gfm' })
      expect(result.source).toBe(source)
      expect(result.diagnostics.filter((entry) => entry.code === 'field-unspellable')).toEqual([])
    }
  })

  it('keeps the box of a task item whose text starts with a pair', () => {
    const source = '- [x] [ ] w\n\n[y]: /u\n'
    expect(write(parse(source, { positions: false }))).toBe(source)
  })
})
