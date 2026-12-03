import { describe, expect, it } from 'vitest'
import { format } from '../src/index.ts'

const CELL = '\\``a|b`'

describe('carve#7433: an escaped backtick before a code span with a pipe in a header cell', () => {
  it.each([
    ['one cell', `|= ${CELL} |\n`],
    ['a body below', `|= ${CELL} |\n| x |\n`],
    ['the last header cell', `|= c |= ${CELL} |\n| x | y |\n`],
    ['the first header cell', `|= ${CELL} |= d |\n| x | y |\n`],
    ['the second head row', `|= c |\n|= ${CELL} |\n| x |\n`],
    ['head and body', `|= ${CELL} |\n| ${CELL} |\n`],
    ['an aligned cell', `|={>} ${CELL} |\n`],
    ['a quote', `> |= ${CELL} |\n> | x |\n`],
    ['a list item', `- |= ${CELL} |\n  | x |\n`],
  ])('keeps %s', (_, source) => {
    expect(format(source)).toBe(source)
  })
})
