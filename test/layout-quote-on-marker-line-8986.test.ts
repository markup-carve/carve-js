import { describe, expect, it } from 'vitest'
import { lint, parseWithLayout } from '../public/index.ts'

const UNEVEN = 'uneven-list-indent'
type Columns = [number | undefined, number | undefined][]

const codes = (source: string): string[] => lint(source).map(({ code }) => code)

/** The marker and the content column of each entry inside the quotes. */
function columnsInQuotes(source: string): Columns {
  const bytes = Buffer.from(source)
  return parseWithLayout(source).layout.nodes
    .filter(({ markerColumn, startOffset }) => markerColumn !== undefined && bytes.subarray(0, startOffset).includes('> '))
    .map(({ markerColumn, contentColumn }) => [markerColumn, contentColumn])
}

const ALIGNED: Record<string, [string, Columns]> = {
  bullets: ['- > - ok\n  > - ok2\n', [[0, 2], [0, 2]]],
  numbers: ['- > 1. a\n  > 2. b\n', [[0, 3], [0, 3]]],
  'in a numbered item': ['1. > - a\n   > - b\n', [[0, 2], [0, 2]]],
  'in a bare dot item': ['. > - a\n  > - b\n', [[0, 2], [0, 2]]],
  'two quotes': ['- > > - a\n  > > - b\n', [[0, 2], [0, 2]]],
  'an item inside a quote': ['> - > - a\n>   > - b\n', [[0, 2], [0, 2], [0, 2]]],
  'a quote in an item in a quote': ['- > - > - a\n  >   > - b\n', [[0, 2], [0, 2], [0, 2]]],
  'an item with attributes': ['-{.x} > - a\n      > - b\n', [[0, 2], [0, 2]]],
  'a task item': ['- [>] > - a\n  > - b\n', [[0, 2], [0, 2]]],
  'a tab behind the marker': ['- \t> - a\n\t> - b\n', [[0, 2], [0, 2]]],
  'a description': [':: t\n: > - a\n  > - b\n', [[0, 2], [0, 2]]],
  'a footnote': ['[^é]: > - a\n      > - b\n\nx[^é]\n', [[0, 2], [0, 2]]],
  'indented alike': ['- >  - a\n  >  - b\n', [[1, 3], [1, 3]]],
  headings: ['- > # a\n  > # b\n', [[0, undefined], [0, undefined]]],
}

describe('a quote mark on the marker line of a list item (carve#8986, C2-B-003)', () => {
  it.each(Object.entries(ALIGNED))('counts the columns from the mark: %s', (_name, [source, columns]) => {
    expect(columnsInQuotes(source)).toEqual(columns)
    expect(codes(source)).not.toContain(UNEVEN)
  })

  it.each([
    ['- - a\n  - b\n'], ['- > x\n  > - a\n  > - b\n'], ['- x\n\n  > - a\n  > - b\n'],
  ])('still reports nothing for %j', (source) => {
    expect(codes(source)).not.toContain(UNEVEN)
  })

  it('still reports an uneven list in the quote', () => {
    expect(columnsInQuotes('- >  - a\n  > - b\n')).toEqual([[1, 3], [0, 2]])
    expect(codes('- >  - a\n  > - b\n')).toContain(UNEVEN)
  })

  it('compares the lines below with the content column from the same mark', () => {
    const styles = parseWithLayout('- > - a\n  >   b\n').layout.nodes.map(({ continuationStyle }) => continuationStyle)
    expect(styles.filter((style) => style !== undefined)).toEqual(['indent', 'indent'])
  })

  it('counts no line with a list marker as a blank line of the quote above it', () => {
    const [quote] = parseWithLayout('> a\n- >\n').layout.nodes
    expect(quote).toMatchObject({ startOffset: 0, blankLinesAfter: 0 })
  })

  it.each([
    ['- > a\n  ::: >\n  b\n  :::\n', 1],
    ['- > - a\n  ::: >\n  b\n  :::\n', 1],
    ['- > 1. a\n  ::: >\n  b\n  :::\n', 1],
    ['- > - a\n::: >\nb\n:::\n', 0],
  ])('takes the item around the quote as the owner of a fence that ends it: %j', (source, reports) => {
    expect(codes(source).filter((code) => code === 'quote-fence-ends-the-quote-above')).toHaveLength(reports)
  })
})
