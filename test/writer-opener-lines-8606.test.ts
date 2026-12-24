// C2-W-088, C2-W-092: the writer finds the line of a block opener behind a span over two lines and below attributes.
import { describe, expect, it } from 'vitest'
import { format, parse, write } from '../src/index.ts'

function expectStable(source: string, expected: string): void {
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(write(parse(source))).toBe(expected)
}

describe('C2-W-092: opener lines below a span that crosses a line break', () => {
  it.each([
    ['> - `\n`\n- >', '> - `\n>   `\n>   \\- \\>\n'],
    ['[^x]: n`\n`\n- >\n#', '[^x]: n`\n  `\n  \\- \\>\n  #\n'],
    ['> - `a\nb`\n- # x', '> - `a\n>   b`\n>   \\- \\# x\n'],
    ['> - $`\n`\n- 1. x', '> - $`\n>   `\n>   \\- 1\\. x\n'],
    ['`\n>`*[\n|*[^\n{]|', '`\n>`*[\n\\|*[^{]|\n'],
  ])('carve#8449, carve#8606: escapes each opener of the line below in %j', (source, expected) => {
    expectStable(source, expected)
  })
})

describe('C2-W-088: opener lines of a paragraph below an attribute line', () => {
  it.each([
    ['{a}\n [x]: u\n>\n> - a', '{a}\n\\[x]: u\n\\>\n\\> \\- a\n'],
    ['{a}\n [x]: u\n>\n> 1. a', '{a}\n\\[x]: u\n\\>\n\\> 1\\. a\n'],
    ['{a}\n [x]: u\n>\n> # a', '{a}\n\\[x]: u\n\\>\n\\> \\# a\n'],
  ])('carve#8456: escapes the opener behind the quote mark in %j', (source, expected) => {
    expectStable(source, expected)
  })

  it.each([
    ['{a}\n [x]: u\n- >', '{a}\n\\[x]: u\n\\- \\>\n'],
    ['{:fr}\n [x]: u\n# x', '{:fr}\n\\[x]: u\n\\# x\n'],
  ])('keeps the lines of %j in the paragraph', (source, expected) => {
    expectStable(source, expected)
  })

  it.each(['{a}\n1.5\n\\***\n', '{a}\n`foo`!a\n\\***\n', '> {a}\n> 1.5\n> \\***\n'])(
    'leaves the first content line of %j as it is, since the paragraph starts there', (source) => {
      expectStable(source, source)
    })
})
