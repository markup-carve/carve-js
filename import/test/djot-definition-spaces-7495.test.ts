import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const source = (input: string): string => importDocument(input, { from: 'djot' }).source

describe('Djot link definitions whose destination ends in spaces or tabs (carve#7495)', () => {
  const trailing = ['', ' ', '  ', '\t', ' \t', '\t ', ' '.repeat(9)]
  const ends = ['\n', '\r\n', '']

  it.each(trailing.flatMap(after => ends.map(end => [after, end] as const)))('one line, %j then %j', (after, end) => {
    expect(source(`[x][r]\n\n[r]: /u${after}${end}`)).toBe('[x](/u)\n')
  })

  it.each(trailing.flatMap(first => trailing.map(last => [first, last] as const)))('split, %j and %j', (first, last) => {
    expect(source(`[x][r]\n\n[r]: /u${first}\n  /v${last}\n`)).toBe('[x](/u/v)\n')
    expect(source(`[x][r]\n\n[r]:${first}\n  /u${last}\n  /v${first}\n`)).toBe('[x](/u/v)\n')
  })

  it('reads the definition in a quote, a list item and a div', () => {
    expect(source('[x][r]\n\n> [r]: /u \n>  /v \n')).toContain('[x](/u/v)')
    expect(source('[x][r]\n\n- [r]: /u \n')).toContain('[x](/u)')
    expect(source('[x][r]\n\n::: box\n[r]: /u \n:::\n')).toContain('[x](/u)')
  })

  it('ends the definition before the next block', () => {
    expect(source('[x][r] [y][s]\n\n[r]: /u \n[s]: /w\t\n\npara\n')).toBe('[x](/u) [y](/w)\n\npara\n')
    expect(source('[x][r]\n\n[r]: /u \npara\n')).toBe('[x](/u)\n\npara\n')
  })

  it.each(trailing)('keeps a line with a title as text, %j', after => {
    expect(source(`[r]: /u "t"${after}\n`)).toBe(source('[r]: /u "t"\n'))
  })

  it('keeps a footnote definition a footnote', () => {
    expect(source('a[^n]\n\n[^n]: /u \n')).toBe('a[^n]\n\n[^n]: /u\n')
  })
})
