import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('strong after a word with an escaped opener (carve#7227)', () => {
  it('uses the reported HTML fallback', () => {
    expect(markdown('x{*`a\n*}')).toBe('x<strong>\\`a</strong>\n')
  })

  it('uses the fallback for 1000 word and content variants', () => {
    const before = ['x', 'word', '7', 'é', 'alpha', 'q', 'lead', 'z', 'two', 'end']
    const first = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
    const last = ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't']
    let checked = 0
    for (const word of before) for (const a of first) for (const b of last) {
      expect(markdown(`${word}{*\`${a}${b}\n*}`)).toBe(`${word}<strong>\\\`${a}${b}</strong>\n`)
      checked++
    }
    expect(checked).toBe(1000)
  })

  it.each([
    ['> x{*`a\n> *}', '> x<strong>\\`a</strong>\n'],
    ['- x{*`a\n  *}', '- x<strong>\\`a</strong>\n'],
    ['x{*`a\n*} after', 'x<strong>\\`a</strong>\nafter\n'],
  ])('uses the fallback with nesting and siblings: %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
