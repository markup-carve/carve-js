import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse, write } from '../src/index.ts'

const LEADS = ['- ', '. ', '> - ', '- - ', '- > - ', '- a\n- ']
const TAILS = ['/b/ w', '*b* w', '/b/ [z](/u)', '/b/ w \\[c]', '*b* w \\[c]', '/b/ /c/ \\[d]', '/b/ *c* \\[d]']

// markup-carve/carve#7442: C2-W-069 writes the braced form only where the bare delimiter would not open or close.
describe('emphasis behind an escaped task-shaped pair', () => {
  it('keeps the bare delimiters', () => {
    for (const lead of LEADS) for (const tail of TAILS) for (const end of ['\n', '\n\n[y]: /u\n']) {
      const source = `${lead}\\[x] ${tail}${end}`
      expect(write(parse(source, { positions: false }))).toBe(source)
    }
  })

  it('keeps them behind more than one space', () => {
    for (const gap of ['  ', '    ', '     ', '      ']) {
      const source = `- \\[x]${gap}/b/ w \\[c]\n`
      expect(write(parse(source, { positions: false }))).toBe(source)
    }
  })

  it('reads a pair that stands in several text nodes', () => {
    const source = '- \\[x] w /b/ \\[c]\n\n[y]: /u\n'
    for (const parts of [['[', 'x] w '], ['[x', '] w '], ['[x]', ' w '], ['[x] ', 'w '], ['[', 'x', ']', ' ', 'w ']]) {
      const tree = parse(source, { positions: false })
      const list = tree.children[0]
      const leaf = list?.type === 'list' ? list.children[0] : undefined
      const paragraph = leaf?.type === 'list_item' ? leaf.children[0] : undefined
      if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
      paragraph.children.splice(0, 1, ...parts.map((value) => ({ type: 'text' as const, value })))
      expect(write(tree)).toBe(source)
    }
  })

  it('escapes the bracket and not the mark of the box', () => {
    for (const mark of ['>', '-', '/']) {
      const source = `- \\[${mark}] \\[c] /b/\n`
      expect(write(parse(source, { positions: false }))).toBe(source)
    }
  })

  it('imports from GFM with the bare delimiters', () => {
    expect(importDocument('- \\[x] *b* [z](/u)\n', { from: 'gfm' }).source).toBe('- \\[x] /b/ [z](/u)\n')
    expect(importDocument('- \\[x] *b* w [c]\n', { from: 'gfm' }).source).toBe('- \\[x] /b/ w \\[c]\n')
  })
})
