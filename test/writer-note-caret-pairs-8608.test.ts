// C2-W-088, C2-I-089: behind an unclosed `^[` a pair keeps the backslash of its leading caret only where it needs it.
import { describe, expect, it } from 'vitest'
import { format, parse, render, write } from '../src/index.ts'

describe('C2-W-088: a caret pair does not keep the backslash another pair needs (carve#8608)', () => {
  it.each([
    ['^[a [\\^[b]](u) [\\^[b]](u) z\n', '^[a [^[b]](u) [\\^[b]](u) z\n'],
    ['^[a [\\^b](u) [\\^[b]](/u) [\\^c](t)\n', '^[a [^b](u) [^[b]](/u) [\\^c](t)\n'],
    ['- [x\\]y](u)\n- ^[a [\\^[b]](/u) \\*t*\n', '- [x\\]y](u)\n- ^[a [^[b]](/u) \\*t*\n'],
  ])('writes the shorter form of %j', (source, expected) => {
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(write(parse(source))).toBe(expected)
    expect(render(expected)).toBe(render(source))
  })

  it.each([
    '^[a\\] [\\^b](u) [^](u)\n',
    '^[a [\\^b](u) z\n',
    '^[a [\\^b](u) [\\^c](t) [\\^d](v)\n',
  ])('keeps %j, where case eight or the pair itself decides', (source) => {
    expect(format(source)).toBe(source)
    expect(write(parse(source))).toBe(source)
  })
})
