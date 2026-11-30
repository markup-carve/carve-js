import { describe, expect, it } from 'vitest'
import { encodeTree, format, parse } from '../src/index.ts'

const children = (src: string): unknown => (JSON.parse(encodeTree(parse(src, { positions: false }))) as { children: unknown }).children

describe('C2-W-075, C2-B-224: a collapsed reference in a table cell keeps the escapes its key holds (carve-js#5716)', () => {
  it('writes a label that reads back to the same key under normalize', () => {
    for (const source of ['|[\\\\\\^][]|', '|[\\*][]|', '| x | [\\\\\\^][] |', '|[a  \\*][]|', '|[a\\|b\\*][]|', '|[\\\\][]|']) {
      for (const normalize of [false, true]) {
        expect(children(format(source, { normalize })), `${source} ${normalize}`).toEqual(children(source))
      }
    }
  })
})
