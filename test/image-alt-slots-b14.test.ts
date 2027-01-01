import { describe, expect, it } from 'vitest'
import { format, parse, write } from '../src/index.ts'

describe('C2-W-097: an image alt behind a text note keeps its form', () => {
  it.each([
    ['in a title', '::: note "^[![[^ x][^y[x]]](u)"\na\n:::\n'],
    ['in a reference', '^[![[^ x][^y[x]]][k]\n\n[k]: u\n'],
    ['in a caption', '| a |\n^ ^[![[^ x][^y[x]]](u)\n'],
  ])('%s', (_, source) => {
    expect(write(parse(source), { alignTables: true })).toBe(source)
    expect(write(parse(source))).toBe(source)
    expect(format(source)).toBe(source)
  })

  it('C2-W-075: a reference with a record keeps its raw text', () => {
    const source = '^[![\\[^ x\\]\\[^y\\[x\\]\\]][k]\n\n[k]: u\n'
    expect(format(source)).toBe(source)
  })
})
