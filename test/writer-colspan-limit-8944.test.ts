// C2-W-145, carve#8944: a supplied column span is written as at most 1,000 columns, whatever its count is.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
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

  it('writes the row span of the cell with the columns of the limit (C2-W-145, carve#8906)', () => {
    const rows = [[cell('a', { colspan: COUNT, rowspan: 2 }), cell('b')], [cell('c')]]
    const marks = ' < |'.repeat(999)
    expect(written(doc(table(rows, 1001)))).toEqual([`| a |${marks} b |\n| ^ |${marks} c |\n`, [`field-unspellable ${CELL}/colspan`]])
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

  it('compares the source of a registered extension with the supplied count', () => {
    const box: ExtensionDefinition = {
      name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
      transform: (claim) => claim.form === 'div'
        ? { type: 'block_extension', name: 'test.box', version: '1', children: [], fallback: claim.body } : null,
    }
    const source = `::: box\n| a |${' < |'.repeat(999)}\n:::\n`
    const document = parse(source, { extensions: [box] }) as DocumentNode
    expect(writeWithDiagnostics(document, { extensions: [box] })).toEqual({ source, diagnostics: [] })
    const edited = JSON.parse(JSON.stringify(document), (_, value: Fields | Fields[] | null): unknown =>
      Array.isArray(value) ? value.filter((node) => node['span'] !== 'colspan')
        : value?.['colspan'] === 1000 ? { ...value, colspan: COUNT } : value) as DocumentNode
    const { diagnostics } = writeWithDiagnostics(edited, { extensions: [box] })
    expect(diagnostics.map(({ path }) => path)).toContain('/children/0/fallback/0/children/0/children/0/children/0/colspan')
  })

  it('reports a cell whose blocks are written as text for both', () => {
    const blocks = ['a', 'b'].map((value) => ({ type: 'paragraph', children: [text(value)] }))
    const [source, reports] = written(doc(table([[{ ...cell('', { colspan: COUNT }), children: blocks }]], 1000)))
    expect(source).toBe(`| a b |${' < |'.repeat(999)}\n`)
    expect(reports).toEqual([`structure-unspellable ${CELL}`, `field-unspellable ${CELL}/colspan`])
  })

  it('names a cell at each of its places by the marks behind it there', () => {
    const shared = cell('a', { colspan: 1001 })
    const marks = Array.from({ length: 1000 }, () => ({ type: 'table_cell', header: false, span: 'colspan', children: [] }))
    expect(written(doc(table([[shared], [shared, ...marks], [shared]], 1001)))).toEqual([
      `| a |${' < |'.repeat(999)}\n| a |${' < |'.repeat(1000)}\n| a |${' < |'.repeat(999)}\n`,
      [0, 2].map((row) => `field-unspellable /children/0/children/0/children/${row}/children/0/colspan`)])
  })

  it('names a comment in front of the rows and not the table', () => {
    const holder = table([[cell('a', { colspan: COUNT })]], 1000)
    const [source, reports] = written(doc({ ...holder,
      children: [{ type: 'comment', form: 'line', value: 'c' }, ...holder['children'] as Fields[]] }))
    expect(source).toBe(`%% c\n| a |${' < |'.repeat(999)}\n`)
    expect(reports).toEqual(['structure-unspellable /children/0/children/0',
      'field-unspellable /children/0/children/1/children/0/children/0/colspan'])
  })

  // The texts need an escape that the writer finds after the row, so it writes the row again.
  it.each([['a|b `c', 'd` e'], ['`', '`'], ['*a', 'b*'], ['a\nb', 'c'], ['a\0', '%%']])('writes %j beside %j as with 1,000 columns', (one, other) => {
    const holder = (count: number): DocumentNode => doc(table([[cell(one, { colspan: count }), cell(other)]], 1001))
    const [source, reports] = written(holder(1000))
    expect(written(holder(COUNT))).toEqual([source, [`field-unspellable ${CELL}/colspan`, ...reports]])
  })

  // An escape for a stray code span compares the rows of the tree with the source once more, after the write.
  it('does not read the count where a text outside the table is written again', () => {
    const beside = { type: 'paragraph', children: [text('``[z](u)`c`'), { type: 'comment', form: 'braced', value: 'q %} r' }, text('y')] }
    const [source, reports] = written(doc(beside, wide(1000)))
    const [cut, cutReports] = written(doc(beside, wide(COUNT)))
    expect(cut).toBe(source)
    expect(cutReports).toEqual([...reports, 'field-unspellable /children/1/children/0/children/0/children/0/colspan'])
  })

  it('adds no report for another span of a row that is written again', () => {
    const link = { type: 'link', href: 'a`b', children: [text('x')] }
    const row = (count: number): DocumentNode => doc(table([[{ ...cell(''), children: [{ type: 'cell_paragraph', children: [link] }] },
      cell('`c` ^[n]'), cell('a`b'), cell('p', { colspan: 2 }), cell('w', { colspan: count })]], 1005))
    const [source, reports] = written(row(1000))
    expect(written(row(COUNT))).toEqual([source,
      [...reports, 'field-unspellable /children/0/children/0/children/0/children/4/colspan']])
  })

  // The two links are joined by a stray code span, so the reports of the cells behind them are placed by the source.
  it.each<[string, (count: number) => Fields[], number]>([
    ['behind a cell', (count) => [cell('v'), cell('w', { colspan: count })], 3],
    ['with an alignment', (count) => [cell('w', { colspan: count, align: 'right' }), cell('p')], 2],
  ])('adds only the count to the reports of a row with joined cells: %s', (_name, rest, at) => {
    const link = (): Fields => ({ type: 'link', href: 'a`b', children: [text('x')] })
    const joined = (): Fields => ({ ...cell(''), children: [{ type: 'cell_paragraph', children: [link()] }] })
    const holder = (count: number): DocumentNode => doc(table([[joined(), joined(), ...rest(count)]], 1002))
    const [source, reports] = written(holder(1000))
    const [cut, cutReports] = written(holder(COUNT))
    const count = `field-unspellable /children/0/children/0/children/0/children/${at}/colspan`
    expect(cut).toBe(source)
    expect(cutReports.filter((report) => report !== count)).toEqual(reports.filter((report) => report !== count))
    expect(cutReports.filter((report) => report === count)).toHaveLength(1)
  })

  it('leaves the supplied tree as it is and throws from `write`', () => {
    const document = doc(wide(COUNT))
    const before = JSON.stringify(document)
    expect(() => write(document)).toThrow(CarveWriteError)
    expect(JSON.stringify(document)).toBe(before)
  })
})
