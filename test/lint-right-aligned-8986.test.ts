// C2-B-030: ordered markers that end at one column are right-aligned, wherever their text starts.
import { describe, expect, it } from 'vitest'
import { lint } from '../src/index.ts'

const RULES: ReadonlySet<string> = new Set(['uneven-list-indent', 'ordered-marker-right-aligned'])
const found = (source: string): [string, number][] => lint(source).filter((entry) => RULES.has(entry.code))
  .map((entry) => [entry.code, entry.range?.startOffset ?? -1])

describe('the marker of an ordered list that stands left of the one above it', () => {
  it.each<[string, string, number[]]>([
    ['one space each', ' 9. a\n10. b\n', [6]],
    ['more space behind the first marker', ' 9.  a\n10. b\n', [7]],
    ['more space behind the second marker', ' 9. a\n10.  b\n', [6]],
    ['three digits', '  9. a\n 10.  b\n100. c\n', [8, 15]],
    ['a parenthesis', ' 9)  a\n10) b\n', [7]],
    ['roman numerals', '  i.  a\n ii. b\niii. c\n', [9, 15]],
    ['a blank line between', ' 9.  a\n\n10. b\n', [8]],
    ['in a quote', '>  9.  a\n> 10. b\n', [11]],
  ])('%s: is right-aligned where both markers end at one column', (_name, source, at) => {
    expect(found(source)).toEqual(at.map((offset) => ['ordered-marker-right-aligned', offset]))
  })

  it.each<[string, string, number]>([
    ['the text of both starts at one column', '  9. a\n10.  b\n', 7],
    ['the same width', ' 1. a\n2. b\n', 6],
    ['the text of a marker of the same width is aligned', ' 1. a\n2.  b\n', 6],
    ['a bullet list', ' -  a\n- b\n', 6],
  ])('%s: is uneven where the markers end at different columns', (_name, source, at) => {
    expect(found(source)).toEqual([['uneven-list-indent', at]])
  })
})
