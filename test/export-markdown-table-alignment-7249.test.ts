import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('resolved table alignment in Markdown (carve#7249)', () => {
  it.each([
    ['{aligns=left}\n|={>} A |\n| a |\n', '| A |\n| ---: |\n| a |\n'],
    ['{aligns=right}\n|={<} A |\n| a |\n', '| A |\n| :--- |\n| a |\n'],
    ['{aligns=right}\n|={~} A |\n| a |\n', '| A |\n| :---: |\n| a |\n'],
    ['{aligns=left,left}\n|= B |={>} A |\n| b | a |\n', '| B | A |\n| :--- | ---: |\n| b | a |\n'],
    ['{aligns=right}\n|={>} A |\n| a |\n', '| A |\n| ---: |\n| a |\n'],
  ])('uses the resolved column alignment for %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})

describe('a table whose spans are counts, as an import gives them', () => {
  const html = '<table><tr><th>Plan</th><th>Cost</th><th>Tax</th></tr><tr><td rowspan="2">A</td><td>20</td><td>2</td></tr>'
    + '<tr><td>30</td><td>3</td></tr><tr><td colspan="2">Total tax</td><td>5</td></tr></table>'
  const imported = (source: string) => importDocument(source, { from: 'html' }).tree
  const marked = '|= Plan |= Cost |= Tax |\n| A | 20 | 2 |\n| ^ | 30 | 3 |\n| Total tax | < | 5 |\n'

  it('keeps each Markdown cell in its column, as the span marks do', () => {
    const output = '| Plan | Cost | Tax |\n| --- | --- | --- |\n| A | 20 | 2 |\n|  | 30 | 3 |\n| Total tax |  | 5 |\n'
    expect(toMarkdown(imported(html)).output).toBe(output)
    expect(markdown(marked)).toBe(output)
  })

  it('keeps each ANSI cell in its column', () => {
    const { output } = toAnsi(imported(html), { useColors: false })
    expect(output).toContain('│           │ 30   │ 3   │\n│ Total tax │      │ 5   │')
    expect(output).toBe(toAnsi(parse(marked), { useColors: false }).output)
  })

  it('writes no empty cell in plain text', () => {
    expect(toPlainText(imported(html)).output).toBe('Plan | Cost | Tax\nA | 20 | 2\n30 | 3\nTotal tax | 5\n')
  })

  it('takes the alignment of a column from the cells that stand in it', () => {
    const source = '<table><tr><td rowspan="2">a</td><td>b</td></tr><tr><td align="right">c</td></tr></table>'
    expect(toMarkdown(imported(source)).output).toBe('|  |  |\n| --- | ---: |\n| a | b |\n|  | c |\n')
  })

  it('writes no slots for a count past the last column', () => {
    const tree = parse('| a | b |\n| c | d |\n')
    const table = tree.children[0]
    if (table?.type !== 'table' || table.children[0]?.type !== 'table_body') throw new Error('table missing')
    const row = table.children[0].children[0]
    if (row?.type !== 'table_row') throw new Error('row missing')
    row.children[0]!.colspan = 1_000_000
    expect(toMarkdown(tree).output).toBe('|  |  |  |\n| --- | --- | --- |\n| a |  | b |\n| c | d |  |\n')
  })
})

it('C2-H-056: reports the cells of the row header columns as demoted header cells', () => {
  const { output, diagnostics } = toMarkdown(parse('{body-rows=1 body-header-cols=1}\n|= City |= Revenue |\n| Paris | 12 |\n'))
  expect(output).toBe('| City | Revenue |\n| --- | --- |\n| Paris | 12 |\n')
  expect(diagnostics.map(({ code }) => code)).toEqual(['table-header-cell-demoted'])
})

it('C2-B-213: a data cell in the head gives its column no alignment', () => {
  expect(markdown('{header-rows=2}\n|={>v} Price |\n|{<^} USD |\n| 42 |\n')).toBe('| Price |\n| ---: |\n| USD |\n| 42 |\n')
})
