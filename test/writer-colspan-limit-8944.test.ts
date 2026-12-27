// C2-W-145, carve#8944: a supplied column span is written as at most 1,000 columns, whatever its count is.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { CarveWriteError, parse, render, write, writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const COUNT = 100_000_000
const CELL = '/children/0/children/0/children/0/children/0'

const text = (value: string): Fields => ({ type: 'text', value })
const cell = (value: string, fields: Fields = {}): Fields =>
  ({ type: 'table_cell', header: false, ...fields, children: [{ type: 'cell_paragraph', children: [text(value)] }] })
const table = (rows: Fields[][], columns: number): Fields => ({
  type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })),
  children: [{ type: 'table_body', children: rows.map((children) => ({ type: 'table_row', children })) }],
})
const doc = (...children: Fields[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children }) as unknown as DocumentNode
const wide = (colspan: number, fields: Fields = {}): Fields => table([[cell('a', { colspan, ...fields }), cell('b')]], 1001)

const ROW = `| a |${' < |'.repeat(999)} b |\n`

const written = (document: DocumentNode): [string, string[]] => {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a supplied colspan past 1,000', () => {
  it('writes 1,000 in full with no report', () => {
    expect(written(doc(wide(1000)))).toEqual([ROW, []])
  })

  // CC-9487, CC-9488 and CC-9493 of the specification.
  it.each([1001, 5000, COUNT, Number.MAX_SAFE_INTEGER])('writes %d as 1,000 columns and reports the count', (count) => {
    expect(written(doc(wide(count)))).toEqual([ROW, [`field-unspellable ${CELL}/colspan`]])
  })

  it('reports a list of columns of another length in front', () => {
    const [source, reports] = written(doc(table([[cell('a', { colspan: COUNT }), cell('b')]], 2)))
    expect(source).toBe(ROW)
    expect(reports).toEqual(['field-unspellable /children/0/columns', `field-unspellable ${CELL}/colspan`])
  })

  it('keeps 1,500 marks of the tree', () => {
    const source = `| a |${' < |'.repeat(1500)}\n`
    expect(written(parse(source) as DocumentNode)).toEqual([source, []])
    expect(render(source)).toContain('<td colspan="1501">a</td>')
  })

  it('reports the row span of the cell too', () => {
    const rows = [[cell('a', { colspan: COUNT, rowspan: 2 }), cell('b')], [cell('c')]]
    expect(written(doc(table(rows, 1001)))[1]).toEqual([`field-unspellable ${CELL}/colspan`, `field-unspellable ${CELL}/rowspan`])
  })

  it('reports each cell past the limit', () => {
    const [source, reports] = written(doc(table([[cell('a', { colspan: COUNT })], [cell('b', { colspan: COUNT })]], 1000)))
    expect(source).toBe(`| a |${' < |'.repeat(999)}\n| b |${' < |'.repeat(999)}\n`)
    expect(reports).toEqual([`field-unspellable ${CELL}/colspan`, 'field-unspellable /children/0/children/0/children/1/children/0/colspan'])
  })

  it('reports a cell in a container', () => {
    expect(written(doc({ type: 'block_quote', children: [wide(COUNT)] }))).toEqual([`> ${ROW}`,
      ['field-unspellable /children/0/children/0/children/0/children/0/children/0/colspan']])
  })

  it('adds no report for a table that a cell holds as text', () => {
    const holder = (count: number): DocumentNode => doc(table([[{ type: 'table_cell', header: false, children: [wide(count)] }]], 1))
    expect(written(holder(COUNT))).toEqual(written(holder(1000)))
  })

  // The source of an extension stands for its fallback, so nothing of the table is cut there.
  it.each<[string, Fields, string[]]>([
    ['reports the count in a fallback that is written', {}, ['field-unspellable /children/0/fallback/0/children/0/children/0/children/0/colspan']],
    ['adds no report for a fallback behind a source', { source: { form: 'div', name: 'box', body: 'x\n' } }, []],
  ])('%s', (_name, fields, expected) => {
    const extension = { type: 'block_extension', name: 'test.box', version: '1', children: [], fallback: [wide(COUNT)], ...fields }
    const document = { ...doc(extension), extensions: [{ name: 'test.box', version: '1', required: false, slots: [] }] } as unknown as DocumentNode
    expect(written(document)[1].filter((report) => report.endsWith('/colspan'))).toEqual(expected)
  })

  it('leaves the supplied tree as it is and throws from `write`', () => {
    const document = doc(wide(COUNT))
    const before = JSON.stringify(document)
    expect(() => write(document)).toThrow(CarveWriteError)
    expect(JSON.stringify(document)).toBe(before)
  })
})
