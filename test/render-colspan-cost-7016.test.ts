// carve-js#7016: the HTML render of a supplied table keeps the columns of a count as ranges (C2-A-093), so its work does
// not grow with the count, and the count is written as supplied.
import { Session } from 'node:inspector'
import { afterAll, describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/index.ts'

type Fields = Record<string, unknown>

const COUNT = 100_000_000

const cell = (value: string, fields: Fields = {}): Fields =>
  ({ type: 'table_cell', header: false, ...fields, children: [{ type: 'cell_paragraph', children: [{ type: 'text', value }] }] })
const group = (type: string, rows: Fields[][], fields: Fields = {}): Fields =>
  ({ type, ...fields, children: rows.map((children) => ({ type: 'table_row', children })) })
const doc = (columns: Fields[], ...children: Fields[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: columns.map((column) => ({ type: 'table_column', ...column })), children }],
}) as unknown as DocumentNode

const lines = (html: string): string[] => html.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('<tr>'))

// Only a function compiled after this start has its loops counted, so the engine is imported behind it.
const session = new Session()
session.connect()
session.post('Profiler.enable')
session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
const { render } = await import('../src/index.ts')

afterAll(() => {
  session.post('Profiler.stopPreciseCoverage')
  session.disconnect()
})

/** How often the engine enters a function or a block of one, a loop body included, since the last call. */
function entered(): number {
  let sum = 0
  session.post('Profiler.takePreciseCoverage', (_, { result }) => {
    for (const { url, functions } of result) {
      if (!url.includes('/src/')) continue
      for (const { ranges } of functions) for (const { count } of ranges) sum += count
    }
  })
  return sum
}

function work(run: () => void): number {
  entered()
  run()
  return entered()
}

const SHAPES: [string, (count: number) => DocumentNode, (count: number) => string[]][] = [
  ['the reproduction', (count) => doc([{}, {}], group('table_body', [[cell('a', { colspan: count }), cell('b')]])),
    (count) => [`<tr><td colspan="${count}">a</td><td>b</td></tr>`]],
  ['with a row span', (count) => doc([{}, {}], group('table_body', [[cell('a', { colspan: count, rowspan: 2 }), cell('b')], [cell('c')]])),
    (count) => [`<tr><td rowspan="2" colspan="${count}">a</td><td>b</td></tr>`, '<tr><td>c</td></tr>']],
  ['in the head', (count) => doc([{}, {}], group('table_head', [[cell('a', { colspan: count, rowspan: 2, align: 'right' }), cell('b')], [cell('c')]])),
    (count) => [`<tr><td rowspan="2" colspan="${count}" style="text-align: right;">a</td><td>b</td></tr>`, '<tr><td>c</td></tr>']],
  ['beside a span mark', (count) => doc([{}, {}], group('table_body', [
    [cell('a', { colspan: count, rowspan: 2 }), cell('b')], [cell('c'), { ...cell(''), span: 'colspan', children: [] }],
  ])), (count) => [`<tr><td rowspan="2" colspan="${count}">a</td><td>b</td></tr>`, '<tr><td colspan="2">c</td></tr>']],
]

describe('carve-js#7016: a huge supplied colspan', () => {
  it.each(SHAPES)('costs no more than one of 1,000 columns: %s', (_name, tree, rows) => {
    const small = tree(1000)
    const large = tree(COUNT)
    // Both run once before, so neither count holds work that is done only once.
    expect(lines(render(small))).toEqual(rows(1000))
    expect(lines(render(large))).toEqual(rows(COUNT))
    const base = work(() => { render(small) })
    expect(base).toBeGreaterThan(100)
    // The ranges of a wider table are a few halvings deeper.
    expect(work(() => { render(large) }) - base).toBeLessThan(10_000)
  })

  it('writes counts up to the largest safe integer', () => {
    const count = Number.MAX_SAFE_INTEGER
    const row = [cell('a', { colspan: count, rowspan: 2 }), cell('b', { colspan: count, rowspan: 2 })]
    expect(lines(render(doc([{}], group('table_body', [row, [cell('c')]]))))).toEqual([
      `<tr><td rowspan="2" colspan="${count}">a</td><td rowspan="2" colspan="${count}">b</td></tr>`, '<tr><td>c</td></tr>',
    ])
  })
})

describe('the columns of a row span', () => {
  const COLUMNS = [{ align: 'left' }, { align: 'center' }, { align: 'right' }]
  const td = (value: string, align: string, spans = ''): string => `<td${spans} style="text-align: ${align};">${value}</td>`

  it('stay covered below a wide cell that crosses them', () => {
    const rows = [[cell('x'), cell('tall', { rowspan: 3 })], [cell('wide', { colspan: 2 })], [cell('p'), cell('q')]]
    expect(lines(render(doc(COLUMNS, group('table_body', rows))))).toEqual([
      `<tr>${td('x', 'left')}${td('tall', 'center', ' rowspan="3"')}</tr>`,
      `<tr>${td('wide', 'left', ' colspan="2"')}</tr>`,
      `<tr>${td('p', 'left')}${td('q', 'right')}</tr>`,
    ])
  })

  it('are used up by an empty row and end with the group', () => {
    const rows = [[cell('a', { rowspan: 2 })], [], [cell('b')]]
    const html = render(doc(COLUMNS, group('table_body', rows), group('table_body', [[cell('c')]])))
    expect(lines(html)).toEqual([`<tr>${td('a', 'left', ' rowspan="2"')}</tr>`, '<tr></tr>', `<tr>${td('b', 'left')}</tr>`, `<tr>${td('c', 'left')}</tr>`])
  })

  /** The rows of a table that the renderer of an extension builds. */
  function built(...groups: Fields[]): string[] {
    const [table] = doc(COLUMNS, ...groups).children
    const document = {
      type: 'document', astVersion: '3.0', extensions: [{ name: 'test.box', version: '1', required: false, slots: [] }],
      children: [{ type: 'block_extension', name: 'test.box', version: '1', children: [], fallback: [] }],
    } as unknown as DocumentNode
    return lines(render(document, { renderers: { 'test.box': { version: '1', render: (_, host) => host.blocks([table!]) } } }))
  }
  const mark = { type: 'table_cell', header: false, span: 'colspan', children: [] }

  it('count in the row without a mark of a table that a renderer builds', () => {
    const rows = [[cell('wide', { colspan: 2 }), cell('c')], [cell('a', { colspan: 2 }), mark, cell('d')]]
    expect(built(group('table_body', rows, { rowHeadColumns: 2 }))).toEqual([['wide', 'c'], ['a', 'd']].map(([wide, last]) =>
      `<tr><th colspan="2" scope="row" style="text-align: left;">${wide}</th>${td(last!, 'right')}</tr>`))
  })

  it('give the mark of a head cell to the column the cell is written in', () => {
    const head = group('table_head', [[cell('w', { colspan: 2 }), cell('h', { valign: 'top' })]])
    const rows = built(head, group('table_body', [[cell('x'), cell('y'), cell('z')], [cell('p', { colspan: 2 }), mark, cell('q')]]))
    expect(rows[1]).toBe(`<tr>${td('x', 'left')}${td('y', 'center')}<td style="text-align: right; vertical-align: top;">z</td></tr>`)
  })

  it('stay apart behind a count of the largest safe integer', () => {
    const wide = { colspan: Number.MAX_SAFE_INTEGER }
    const head = [cell('h', wide), cell('i', { valign: 'top' }), cell('j', { valign: 'bottom' })]
    // C2-A-089: the table declares one column, so the two behind it take no mark from the head.
    const html = render(doc([{}], group('table_head', [head]), group('table_body', [[cell('a', wide), cell('b'), cell('c')]])))
    expect(lines(html)[1]).toBe(`<tr><td colspan="${wide.colspan}">a</td><td>b</td><td>c</td></tr>`)
  })
})
