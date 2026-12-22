import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/formats.ts'
import { format, lint, parse, write } from '../src/index.ts'
import { INLINE_OPENER, OPENER, PATH_WORD } from '../src/write-lint-patterns.ts'

describe('C2-W-146 reads an interior byte order mark as content (C2-B-165)', () => {
  it.each([
    ['/a\ufeff', '\\/a\ufeff'], // carve#8485
    [':::\ufeff', '\\:::\ufeff'], // carve#8484
    ['/a.\ufeff', '\\/a.\ufeff'],
    ['/a \ufeff', '\\/a \ufeff'],
    ['*a\ufeff', '\\*a\ufeff'],
    ['> :::\ufeff', '> \\:::\ufeff'],
    ['- /a\ufeff', '- \\/a\ufeff'],
    [':::\u00a0', '\\:::\u00a0'],
    [':::\v', '\\:::\v'],
    ['a\ufeff*x', 'a\ufeff*x'],
    ['a\ufeff/x y', 'a\ufeff/x y'],
    ['/a\u00a0', '/a\u00a0'],
    ['x\u00a0*a', 'x\u00a0\\*a'],
    ['a\n:::\ufeff', 'a\n:::\ufeff'],
  ])('writes %j as %j', (input, expected) => {
    const source = expected + '\n'
    expect(format(input)).toBe(source)
    expect(write(parse(input))).toBe(source)
    expect(format(source)).toBe(source)
    expect(lint(source)).toEqual([])
  })

  it('escapes a slash of imported HTML (carve#8483)', () => {
    expect(importDocument('<p>/a\ufeff</p>', { from: 'html' }).source).toBe('\\/a\ufeff\n')
  })
})

it('drops only the byte order mark from the whitespace class of the catalog', () => {
  const differing = (catalog: RegExp, compiled: RegExp, around: (space: string) => string) =>
    Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code))
      .filter(char => (around(char).search(catalog) < 0) !== (around(char).search(compiled) < 0))
  expect(differing(OPENER, INLINE_OPENER, space => `q${space}/a`)).toEqual(['\ufeff'])
  expect(differing(/^\/\w+[.!?,;:]*\s*$/, PATH_WORD, space => `/a${space}`)).toEqual(['\ufeff'])
})
