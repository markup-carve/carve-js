// carve#7707: C2-B-213 gives a column the mark of the last head cell that starts in it. Every head row, an empty one
// too, uses up one row of a span above, and in a table with span marks a derived count reserves no slot (C2-B-174).
import { describe, expect, it } from 'vitest'
import { assessTablePreservation, render } from '../public/index.ts'
import type { DocumentNode } from '../public/index.ts'

type Cell = Record<string, unknown>

const th = (text: string, fields: Cell = {}): Cell => ({
  type: 'table_cell', header: true, ...fields,
  children: [{ type: 'cell_paragraph', children: [{ type: 'text', value: text }] }],
})
const td = (text: string): Cell => th(text, { header: false })
const row = (children: Cell[]): Cell => ({ type: 'table_row', children })

function tree(head: Cell[][], body: Cell[][], width = 2): DocumentNode {
  return {
    type: 'document', astVersion: '3.0', children: [{
      type: 'table', columns: Array.from({ length: width }, () => ({ type: 'table_column' })),
      children: [{ type: 'table_head', children: head.map(row) }, { type: 'table_body', children: body.map(row) }],
    }],
  } as unknown as DocumentNode
}

const bodyRow = (html: string): string | undefined => /<tbody>\n\s*(<tr>.*<\/tr>)/u.exec(html)?.[1]

function alignedColumns(document: DocumentNode): string[] {
  return assessTablePreservation(document, 'plain').diagnostics
    .filter((entry) => entry.field === 'cell-alignment' && entry.path.includes('/columns/'))
    .map((entry) => entry.path)
}

describe('carve#7707: head marks under a row span', () => {
  it('the reproduction: an empty row uses up the row a span covers', () => {
    const document = tree([[th('H', { rowspan: 2 }), th('I')], [], [th('J', { align: 'right' }), th('K')]], [[td('x'), td('y')]])
    expect(render(document)).toBe([
      '<table>',
      '  <thead>',
      '    <tr><th rowspan="2" scope="col" style="text-align: right;">H</th><th scope="col">I</th></tr>',
      '    <tr></tr>',
      '    <tr><th scope="col" style="text-align: right;">J</th><th scope="col">K</th></tr>',
      '  </thead>',
      '  <tbody>',
      '    <tr><td style="text-align: right;">x</td><td>y</td></tr>',
      '  </tbody>',
      '</table>',
    ].join('\n'))
    expect(alignedColumns(document)).toEqual(['/children/0/columns/0'])
  })

  it('a span on a column right of the last cell of a row is used up too', () => {
    const document = tree([[th('A'), th('B', { rowspan: 2 })], [th('C')], [th('D'), th('E', { align: 'center' })]], [[td('x'), td('y')]])
    expect(bodyRow(render(document))).toBe('<tr><td>x</td><td style="text-align: center;">y</td></tr>')
    expect(alignedColumns(document)).toEqual(['/children/0/columns/1'])
  })

  it('the renderer places a later cell in the column the span leaves free', () => {
    const document = tree([[th('A'), th('B', { rowspan: 2, align: 'left' })], [th('C')], [th('D'), th('E')]], [[td('x'), td('y')]])
    expect(render(document)).toContain('<tr><th scope="col">D</th><th scope="col" style="text-align: left;">E</th></tr>')
  })

  it('body rows: an empty row uses up a body span, so a later cell takes its own column', () => {
    const document = tree([[th('H', { align: 'right' }), th('I', { align: 'center' })]], [[td('a'), td('b')], [td('c'), td('d')]])
    const body = (document.children[0] as unknown as { children: { children: unknown[] }[] }).children[1]!
    body.children = [row([{ ...td('a'), rowspan: 2 }, td('b')]), row([]), row([td('c'), td('d')])]
    expect(render(document)).toContain('<tr><td style="text-align: right;">c</td><td style="text-align: center;">d</td></tr>')
  })

  it('two empty rows under a span of three', () => {
    const document = tree([[th('H', { rowspan: 3 }), th('I')], [], [], [th('J', { align: 'left' }), th('K')]], [[td('x'), td('y')]])
    expect(bodyRow(render(document))).toBe('<tr><td style="text-align: left;">x</td><td>y</td></tr>')
  })

  it('a row the span still covers places its cell right of it', () => {
    const document = tree([[th('H', { rowspan: 2 }), th('I')], [th('J', { align: 'right' })]], [[td('x'), td('y')]])
    expect(bodyRow(render(document))).toBe('<tr><td>x</td><td style="text-align: right;">y</td></tr>')
    expect(alignedColumns(document)).toEqual(['/children/0/columns/1'])
  })

  it('source: a `^` row in the head reserves no slot for a later row (C2-B-174)', () => {
    const html = render('|= a |= b |\n|= ^ |= c |\n|={>} d |= e |\n| x | y |\n')
    expect(html).toContain('<tr><th scope="col" style="text-align: right;">d</th><th scope="col">e</th></tr>')
    expect(bodyRow(html)).toBe('<tr><td style="text-align: right;">x</td><td>y</td></tr>')
  })
})

it('C2-B-213: only a header cell in the head aligns its column', () => {
  const html = (head: string): string => render(`{header-rows=2}\n|={>v} Price |\n${head}\n| 42 |\n`)
  expect(html('|{<^} USD |')).toContain('<td style="text-align: right; vertical-align: bottom;">42</td>')
  expect(html('|={<^} USD |')).toContain('<td style="text-align: left; vertical-align: top;">42</td>')
})
