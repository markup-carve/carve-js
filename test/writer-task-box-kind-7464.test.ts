import { describe, expect, it } from 'vitest'
import { parse, write } from '../src/index.ts'

const LEADS = ['- ', '. ', '> - ', '- - ', '- > - ', '- a\n- ']
const PAIRS = ['\\[x]', '\\[ ]', '\\[>]', '\\[-]']
const TAILS = [' w [c]', ' [c]', ' [ ] w', ' [c] [d]', ' /[c]/ w', ' [l](/u) [c]']

// markup-carve/carve#7464: a task box that only the bare parse holds gives the kind `[` (C2-W-088).
describe('brackets behind an escaped task-shaped pair', () => {
  it('all take a backslash', () => {
    for (const lead of LEADS) for (const pair of PAIRS) for (const tail of TAILS) {
      const expected = `${lead}${pair}${tail.replace(/\[(?!l\])/g, '\\[')}\n`
      expect(write(parse(`${lead}${pair}${tail}\n`, { positions: false }))).toBe(expected)
      expect(write(parse(expected, { positions: false }))).toBe(expected)
    }
  })

  it('stay bare behind a box the tree holds', () => {
    for (const source of ['- [x] [c] w\n', '- [ ] w [c]\n']) {
      expect(write(parse(source, { positions: false }))).toBe(source)
    }
  })
})
