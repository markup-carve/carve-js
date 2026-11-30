// Port of carve-js 0.1.17 test/non-breaking-space.test.ts, "renders the line-block indent as a real nbsp in
// Markdown" (carve#7046): line-block spacing follows the C2-H-043 columns of the HTML render, as U+00A0.
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const NBSP = ' '
const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('line-block spacing in Markdown (carve#7046)', () => {
  it('writes the indent of a line as no-break spaces', () => {
    expect(markdown('::: |\nflush\n  indented\n:::')).toBe(`flush\\\n${NBSP}${NBSP}indented\n`)
  })

  it.each([
    ['::: |\n\tx\n:::', `${NBSP.repeat(4)}x\n`],
    ['::: |\n a  b\n:::', `${NBSP}a${NBSP}${NBSP}b\n`],
    ['::: |\na b\n:::', 'a b\n'],
    ['::: |\n  - x\n:::', `${NBSP}${NBSP}- x\n`],
    ['::: |\n  {*b*}  c\n:::', `${NBSP}${NBSP}**b**${NBSP}${NBSP}c\n`],
    ['::: |\nx\n\n  y\n:::', `x\\\n\\\n${NBSP}${NBSP}y\n`],
  ])('keeps the columns of %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it('writes one no-break space for each one the HTML render writes', () => {
    const pads = [' ', '  ', '\t', ' \t', '   ']
    const words = ['w', '{*b*}', '`c`', 'a_b', '- x', '#']
    let checked = 0
    for (const lead of pads) {
      for (const gap of pads) {
        for (const word of words) {
          const source = `::: |\n${lead}${word}${gap}${word}\n:::`
          const html = render(source).match(/&nbsp;/gu)?.length ?? 0
          expect([...markdown(source)].filter((char) => char === NBSP).length, source).toBe(html)
          checked++
        }
      }
    }
    expect(checked).toBe(150)
  })
})
