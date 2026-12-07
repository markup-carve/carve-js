// carve#7738: on a supplied tree a count the span marks give is derived again (C2-A-135), and a count on a cell no mark
// joins in that axis is an imported span and is written (C2-A-093, C2-H-058).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'

type Cell = Record<string, unknown>

const cell = (text: string | null, fields: Cell = {}): Cell => ({
  type: 'table_cell',
  header: false,
  children: text === null ? [] : [{ type: 'cell_paragraph', children: [{ type: 'text', value: text }] }],
  ...fields,
})
const left = (): Cell => cell(null, { span: 'colspan' })
const up = (): Cell => cell(null, { span: 'rowspan' })
const rows = (cells: Cell[][]): Cell[] => cells.map((children) => ({ type: 'table_row', children }))

function table(groups: Cell[], columns: number | Cell[]): string {
  const cols = typeof columns === 'number' ? Array.from({ length: columns }, () => ({ type: 'table_column' })) : columns
  return render({ type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: cols, children: groups }] } as never)
}

const body = (cells: Cell[][], fields: Cell = {}): Cell => ({ type: 'table_body', children: rows(cells), ...fields })
const tbody = (lines: string[]): string => `<table>\n  <tbody>\n${lines.map((l) => `    ${l}\n`).join('')}  </tbody>\n</table>`

const CASES: [string, Cell[][], number, string[]][] = [
  ['the reproduction: an imported colspan beside a colspan mark', [[cell('wide', { colspan: 2 }), cell('c')], [cell('a'), left(), cell('d')]], 3, [
    '<tr><td colspan="2">wide</td><td>c</td></tr>',
    '<tr><td colspan="2">a</td><td>d</td></tr>',
  ]],
  ['marks only', [[cell('a'), left()], [cell('b'), cell('c')], [up(), cell('d')]], 2, [
    '<tr><td colspan="2">a</td></tr>',
    '<tr><td rowspan="2">b</td><td>c</td></tr>',
    '<tr><td>d</td></tr>',
  ]],
  ['an imported rowspan beside a rowspan mark', [[cell('tall', { rowspan: 2 }), cell('b')], [cell('x')], [cell('c'), cell('d')], [up(), cell('e')]], 2, [
    '<tr><td rowspan="2">tall</td><td>b</td></tr>',
    '<tr><td>x</td></tr>',
    '<tr><td rowspan="2">c</td><td>d</td></tr>',
    '<tr><td>e</td></tr>',
  ]],
  ['a count its marks spell', [[cell('a', { colspan: 2 }), left()]], 2, ['<tr><td colspan="2">a</td></tr>']],
  ['an imported rowspan reserves the columns its marks span', [[cell('a', { rowspan: 2 }), left(), cell('b')], [cell('c')]], 3, [
    '<tr><td rowspan="2" colspan="2">a</td><td>b</td></tr>',
    '<tr><td>c</td></tr>',
  ]],
  ['a rowspan mark under an imported colspan keeps its columns', [[cell('a', { colspan: 2, rowspan: 2 }), cell('b')], [up(), cell('c')]], 3, [
    '<tr><td rowspan="2" colspan="2">a</td><td>b</td></tr>',
    '<tr><td>c</td></tr>',
  ]],
  ['an imported rowspan stays beside a colspan mark', [[cell('a', { rowspan: 2 }), left()], [cell('b')]], 2, [
    '<tr><td rowspan="2" colspan="2">a</td></tr>',
    '<tr><td>b</td></tr>',
  ]],
  // C2-B-172: a `<` whose left cell is covered by a row span from above joins nothing.
  ['a colspan mark right of a rowspan mark joins nothing', [[cell('a'), cell('b')], [up(), left()]], 2, [
    '<tr><td rowspan="2">a</td><td>b</td></tr>',
    '<tr></tr>',
  ]],
  // C2-B-172: a `^` below a cell that spans more than one column joins nothing.
  ['a rowspan mark below a marked colspan joins nothing', [[cell('a'), left()], [up(), cell('b')]], 2, [
    '<tr><td colspan="2">a</td></tr>',
    '<tr><td>b</td></tr>',
  ]],
]

describe('carve#7738: span marks and counts of a supplied table', () => {
  it.each(CASES)('%s', (_name, cells, columns, lines) => {
    expect(table([body(cells)], columns)).toBe(tbody(lines))
  })

  it('places the cells after an imported count for row headers and column alignment', () => {
    const columns = [{ type: 'table_column' }, { type: 'table_column' }, { type: 'table_column', align: 'right' }]
    const right = ' style="text-align: right;"'
    expect(table([body([
      [cell('wide', { colspan: 2 }), cell('c')],
      [cell('a'), left(), cell('d')],
      [cell('tall', { rowspan: 2 }), cell('e'), cell('f')],
      [cell('g'), cell('h')],
    ], { rowHeadColumns: 2 })], columns)).toBe(tbody([
      `<tr><th colspan="2" scope="row">wide</th><td${right}>c</td></tr>`,
      `<tr><th colspan="2" scope="row">a</th><td${right}>d</td></tr>`,
      `<tr><th rowspan="2" scope="row">tall</th><th scope="row">e</th><td${right}>f</td></tr>`,
      `<tr><th scope="row">g</th><td${right}>h</td></tr>`,
    ]))
  })

  it('places the cell after an imported colspan above 1000', () => {
    const columns = [...Array.from({ length: 1001 }, () => ({ type: 'table_column' })), { type: 'table_column', align: 'right' }]
    const html = table([body([[cell('wide', { colspan: 1001 }), cell('tail')], [cell('x'), left()]])], columns)
    expect(html).toContain('<td style="text-align: right;">tail</td>')
  })

  it('joins no rowspan mark across a group (C2-B-174)', () => {
    const head: Cell = { type: 'table_head', children: rows([[cell('h'), cell('i')]]) }
    expect(table([head, body([[up(), cell('b')]])], 2)).toBe(
      '<table>\n  <thead>\n    <tr><td>h</td><td>i</td></tr>\n  </thead>\n'
      + '  <tbody>\n    <tr><td>b</td></tr>\n  </tbody>\n</table>',
    )
  })

  it('derives a count from a run of marks', () => {
    expect(table([body([[cell('a'), cell('b')], [up(), cell('c')], [up(), cell('d')]])], 2)).toBe(tbody([
      '<tr><td rowspan="3">a</td><td>b</td></tr>',
      '<tr><td>c</td></tr>',
      '<tr><td>d</td></tr>',
    ]))
  })

  it('leaves a parsed table as it was', () => {
    expect(render('| a | < |\n| b | c |\n| ^ | d |\n')).toBe(tbody([
      '<tr><td colspan="2">a</td></tr>',
      '<tr><td rowspan="2">b</td><td>c</td></tr>',
      '<tr><td>d</td></tr>',
    ]))
  })
})
