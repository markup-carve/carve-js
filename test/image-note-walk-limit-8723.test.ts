// carve#8723: a walk inside a note against the rule (C2-I-074, C2-I-089, C2-I-118), with a low depth limit, so that short
// inputs reach what else takes 200 open entries.
import { describe, expect, it, vi } from 'vitest'
import { render } from '../src/index.ts'
import { DEPTH_CAP } from '../src/inline-tables.ts'
import { readLiterally } from './support/literal-percent.ts'
import { readInNotes } from './support/second-reading.ts'

vi.mock('../src/inline-tables.ts', async (original) => ({ ...await original<object>(), DEPTH_CAP: 12 }))

const TEXT_NOTE = '![a %% ]\nx %% [^\n![b %% [[]](u)\n^[[^`]]`\n'
const OPEN_NOTE = '^[![a %% ]\nx %% [^\n![b %% [[]](u)\n'
const OPEN_DELIMITERS = '![^[ %% ]\n![[^x][[ %% ]](u)]*x\n'
const OPEN_IMAGES = '![^[ %% ]\n![[^x][[ %% ]](u)]\n'

describe('carve#8723: percent signs settled from inside a note', () => {
  it('has the low limit', () => {
    expect(DEPTH_CAP).toBe(12)
  })

  describe.each([
    ['text notes', TEXT_NOTE], ['open notes', OPEN_NOTE], ['open delimiters', OPEN_DELIMITERS], ['open images', OPEN_IMAGES],
  ])('%s', (_, group) => {
    it.each([1, 5, 8, 11, 12, 13, 14, 16, 25])('reads %i groups like the rule word for word', (count) => {
      const source = group.repeat(count)
      expect(readInNotes(() => render(source))).toBe(readLiterally(() => render(source)))
    })
  })

  it.each([
    [
      'a first pass that goes on with closed brackets among its tokens',
      '^[^[x](`) ]\n^[^[k]x](`) ] ![ %% ]\n]]\n^[^[x](`^[![a %% ]\nx %% [^\n![b %% [[]](u)\nx ^[[^`]]`^[`[^![[]^[[^] %%][^]](u)\n' +
      '^[a ![b{*% %% ]% b](v)\n^[a ![b %% ]\n[^x(u)\n[]\n![ %%\n*} [k]]][ %%\ny []\n',
    ],
    ['a hidden note around one that the first pass opens', '[[[[[[^[[^`]]`^[![[`] %%]\n![^[*[^x][[ %%]]]]()'],
    ['a comment that bares many code spans', '![[[[\n^[[^`]]` %%[\n![[[[*/[]]`](`[][)]][ %%]]()]]'],
    ['a note whose closer depends on how deep the first pass stands', '![^[[[^[[ %%\n%%]]]]*!*x[[^`]*x\n*[[*[[`]*]*x]*x\n^[[][^][]'],
  ])('reads %s like the rule word for word', (_, source) => {
    expect(readInNotes(() => render(source))).toBe(readLiterally(() => render(source)))
  })
})
