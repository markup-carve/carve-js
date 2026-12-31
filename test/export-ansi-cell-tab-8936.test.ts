import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toAnsi, toPlainText } from '../src/export/index.ts'

const boxed = (source: string): string => toAnsi(parse(source), { useColors: false }).output

describe('ANSI export of a tab in a table cell (carve#8936)', () => {
  it('writes the tab as one space', () => {
    expect(boxed('| a\tb | c |\n| abcdefgh | z |\n')).toBe([
      '┌──────────┬───┐',
      '│ a b      │ c │',
      '│ abcdefgh │ z │',
      '└──────────┴───┘',
      '',
    ].join('\n'))
  })

  it('writes each tab of a run, of a header cell and of a code span as one space', () => {
    expect(boxed('|= a\t\tb |\n| `c\td` |\n')).toBe([
      '┌──────┐',
      '│ a  b │',
      '├──────┤',
      '│ c d  │',
      '└──────┘',
      '',
    ].join('\n'))
  })

  it('writes no tab in a colored cell', () => {
    expect(toAnsi(parse('| *a\tb* |\n')).output).toContain('\x1b[1ma b\x1b[0m')
  })

  it('keeps a tab outside a table and in plain text', () => {
    expect(boxed('a\tb\n')).toBe('a\tb\n')
    expect(toPlainText(parse('| a\tb | c |\n')).output).toBe('a\tb | c\n')
  })
})
