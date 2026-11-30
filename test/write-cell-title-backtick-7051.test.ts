// carve#7051: a backtick of a quoted title in a cell pairs with one in a later cell (C2-B-169) unless it is escaped.
import { describe, expect, it } from 'vitest'
import { format, render } from '../src/index.ts'

const cells = (source: string): number => (render(source).match(/<t[hd][ >]/gu) ?? []).length

describe('carve#7051: a backtick of a cell title', () => {
  it.each([
    '|= [a](/x "t\\`") |= `b` |\n',
    '|= ![a](/x "t\\`") |= `b` |\n',
    '|= [a](/x "t\\`") |= b |= `c` |\n',
    '| a | b |\n+ [a](/x "t\\`") | `b` |\n',
  ])('keeps the escape that keeps the columns: %j', (source) => {
    expect(format(source)).toBe(source)
    expect(cells(format(source))).toBe(cells(source))
  })

  it('writes a title backtick that pairs with nothing as it is', () => {
    expect(format('|= [a](/x "t\\`") |= b |\n')).toBe('|= [a](/x "t`") |= b |\n')
    expect(format('[a](/x "t\\`") `b`\n')).toBe('[a](/x "t`") `b`\n')
    expect(format('|= [a](/x "\\`t\\`") |= `b` |\n')).toBe('|= [a](/x "`t`") |= `b` |\n')
  })
})
