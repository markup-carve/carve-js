import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { clauseCaseMismatches } from '../scripts/corpus-checks.ts'
import type { ClauseCase } from '../scripts/corpus.ts'
import { newCaseMismatches, removeCliBundle } from '../scripts/corpus-new.mjs'
import { importDocument } from '../public/import.ts'
import { assessTablePreservation } from '../src/table-preservation.ts'
import {
  type DocumentNode, format, lint, migrateTree, parse, parseWithLayout, render, resolveTree, type TableNode,
  treesEqual, validateLayout, validateTree, write, writeWithDiagnostics,
} from '../src/index.ts'

// The cases of carve#8906, newer than the pin; they leave the fixtures once the pin holds them. CC-9491 is built below.
const { cases } = JSON.parse(readFileSync(new URL('./fixtures/table-spans-8906.json', import.meta.url), 'utf8')) as { cases: ClauseCase[] }

afterAll(removeCliBundle)

type Json = { type: string, [key: string]: unknown }

const cell = (value: string, fields: object = {}): Json =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [{ type: 'text', value }] }], ...fields })
const mark = (span: 'rowspan' | 'colspan'): Json => ({ type: 'table_cell', header: false, span, children: [] })

function table(columns: number, ...rows: Json[][]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{ type: 'table',
    columns: Array.from({ length: columns }, () => ({ type: 'table_column' })),
    children: [{ type: 'table_body', children: rows.map((children) => ({ type: 'table_row', children })) }] }] } as unknown as DocumentNode
}

function written(tree: DocumentNode): { source: string, losses: (string | undefined)[] } {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return { source, losses: diagnostics.map(({ path }) => path) }
}

const CELL = '/children/0/children/0/children'

describe('C2-B-172, C2-B-174, C2-A-092, C2-A-093, C2-W-145: a cell that spans rows and columns (carve#8906)', () => {
  it.each(cases.map((entry) => [entry.id, entry.summary, entry] as const))('%s, %s', (_id, _summary, entry) => {
    expect(entry.kind === undefined ? clauseCaseMismatches(entry) : newCaseMismatches(entry)).toEqual([])
  })

  it('writes the run of `<` of the cell above below it, where the tree has no colspan', () => {
    expect(written(table(3, [cell('a', { rowspan: 2 }), mark('colspan'), cell('b')], [cell('c')])))
      .toEqual({ source: '| a | < | b |\n| ^ | < | c |\n', losses: [] })
  })

  it('adds no second `<` to a row that starts with one', () => {
    expect(written(table(3, [cell('a', { rowspan: 2 }), mark('colspan'), cell('b')], [mark('colspan'), cell('c')])))
      .toEqual({ source: '| a | < | b |\n| ^ | < | c |\n', losses: [] })
  })

  it('ends a row span above a wider cell that the tree gives with its mark', () => {
    expect(written(table(4, [cell('a'), cell('b', { colspan: 2, rowspan: 2 }), cell('c')], [cell('d', { colspan: 2 }), mark('colspan'), cell('e')])))
      .toEqual({ source: '| a | b | < | c |\n| d | < | e |\n', losses: [`${CELL}/0/children/1/rowspan`] })
  })

  it('keeps a row span whose own column mark stands behind the cell to its left', () => {
    expect(written(table(4, [cell('a'), cell('b', { colspan: 2, rowspan: 2 }), cell('c')], [cell('d'), mark('colspan'), cell('e')])))
      .toEqual({ source: '| a | b | < | c |\n| d | ^ | < | e |\n', losses: [] })
  })

  it('holds the columns of a row span with empty cells below a row that ends before them', () => {
    expect(written(table(4, [cell('a'), cell('b'), cell('c', { colspan: 2, rowspan: 3 })], [cell('d')], [cell('e'), cell('f')])))
      .toEqual({ source: '| a | b | c | < |\n| d |\n| e | f | | |\n', losses: [`${CELL}/0/children/2/rowspan`] })
  })

  it('CC-9491, a colspan of 1,001 and a rowspan write 1,000 columns in both rows and report the colspan', () => {
    const marks = '< | '.repeat(999)
    expect(written(table(1001, [cell('a', { colspan: 1001, rowspan: 2 }), cell('b')], [cell('c')])))
      .toEqual({ source: `| a | ${marks}b |\n| ^ | ${marks}c |\n`, losses: [`${CELL}/0/children/0/colspan`] })
  })
})

describe('C2-B-172: which marks join a wider cell', () => {
  const body = (source: string): string => render(source).replace(/\s*\n\s*/gu, '').replace(/^<table>(?:<tbody>)?|(?:<\/tbody>)?<\/table>$/gu, '')

  it.each([
    ['not in a later column of a cell beside another one of the same width', '| a | < | b | < |\n| x | ^ | < | y |\n',
      '<tr><td colspan="2">a</td><td colspan="2">b</td></tr><tr><td>x</td><td colspan="2">^</td><td>y</td></tr>'],
    ['below each of two cells side by side', '| a | < | b | < |\n| ^ | < | ^ | < |\n',
      '<tr><td rowspan="2" colspan="2">a</td><td rowspan="2" colspan="2">b</td></tr><tr></tr>'],
    ['not below a run that did not join', '| a | < | 1 |\n| ^ | x | 2 |\n| ^ | < | 3 |\n',
      '<tr><td colspan="2">a</td><td>1</td></tr><tr><td rowspan="2">^</td><td>x</td><td>2</td></tr><tr><td>&lt;</td><td>3</td></tr>'],
    ['not where the row ends in the run', '| a | < | < |\n| ^ | < |\n',
      '<tr><td colspan="3">a</td></tr><tr><td colspan="2">^</td></tr>'],
    ['in the head, and not in a later column of it', '|= a | < |= b | < |\n| x |= ^ | < | y |\n',
      '<thead><tr><th colspan="2" scope="col">a</th><th colspan="2" scope="col">b</th></tr></thead><tbody>' +
      '<tr><td>x</td><th colspan="2" scope="row">^</th><td>y</td></tr>'],
  ])('%s', (_what, source, html) => expect(body(source)).toBe(html))

  it('cuts the span at the border between two bodies', () => {
    expect(body('{body-rows="1,1"}\n| a | < |\n| ^ | < |\n')).toContain('<td colspan="2">^</td>')
  })

  it('gives each joined mark the text between its pipes (C2-A-158)', () => {
    const source = '| é | < | 1 |\n|  ^ |< | 2 |\n'
    const rows = (parse(source).children[0] as TableNode).children[0]!
    const cells = rows.type === 'comment' || rows.children[1]?.type !== 'table_row' ? [] : rows.children[1].children
    expect(cells.map(({ span, pos }) => [span, Buffer.from(source).subarray(pos!.startOffset, pos!.endOffset).toString()]))
      .toEqual([['rowspan', '  ^ '], ['colspan', '< '], [undefined, ' 2 ']])
  })

  it('keeps an escaped mark as text in the formatter', () => {
    expect(format('|a|<|1|\n|\\^|<|2|\n')).toBe('| a | < | 1 |\n| \\^ | < | 2 |\n')
    expect(lint('| a | < | 1 |\n| \\^ | < | 2 |\n')).toEqual([])
  })
})

describe('C2-W-145: the writer', () => {
  it('ends a row span where a wider cell covers its column (carve#8864)', () => {
    expect(written(table(3, [cell('a'), cell('r', { rowspan: 2 })], [cell('w', { colspan: 2 })], [cell('x'), cell('y')])))
      .toEqual({ source: '| a | r |\n| w | < |\n| x | y |\n', losses: ['/children/0/columns', `${CELL}/0/children/1/rowspan`] })
  })

  it('writes both spans of two cells side by side (carve-js#7080)', () => {
    expect(written(table(4, [cell('a', { colspan: 2, rowspan: 2 }), cell('b', { rowspan: 2 }), cell('c')], [cell('d')])))
      .toEqual({ source: '| a | < | b | c |\n| ^ | < | ^ | d |\n', losses: [] })
  })

  it('adds the marks of a count beside marks that the tree holds', () => {
    expect(written(table(3, [cell('a', { colspan: 2, rowspan: 2 }), mark('colspan'), cell('1')], [cell('2')])))
      .toEqual({ source: '| a | < | 1 |\n| ^ | < | 2 |\n', losses: [] })
    expect(written(table(3, [cell('a', { colspan: 2, rowspan: 2 }), cell('1')], [mark('rowspan'), mark('colspan'), cell('2')])))
      .toEqual({ source: '| a | < | 1 |\n| ^ | < | 2 |\n', losses: [] })
  })
})

describe('C2-A-093: a supplied tree', () => {
  const rows = (fields: object, ...below: Json[]): DocumentNode => table(3, [cell('a', fields), mark('colspan'), cell('1')], below)

  it.each([
    ['accepts a count with the run that joins', { colspan: 2, rowspan: 2 }, [mark('rowspan'), mark('colspan'), cell('2')], undefined],
    ['refuses a count of the rows that the marks do not give', { rowspan: 3 }, [mark('rowspan'), mark('colspan'), cell('2')], '/rowspan'],
  ])('%s', (_what, fields, below, field) => {
    const tree = rows(fields, ...below)
    const group = (tree.children[0] as TableNode).children[0]
    if (group?.type === 'table_body') group.children.push({ type: 'table_row', children: [cell('x'), cell('y'), cell('z')] } as never)
    const check = (): unknown => validateTree(tree)
    if (field === undefined) expect(check).not.toThrow()
    else expect(check).toThrow(`${CELL}/0/children/0${field}`)
  })

  it('derives both counts from the marks', () => {
    const source = '| a | < | 1 |\n| ^ | < | 2 |\n'
    const { document } = resolveTree(rows({}, mark('rowspan'), mark('colspan'), cell('2')))
    expect(treesEqual(document, parse(source))).toBe(true)
  })

  it('loses no cell of the span in HTML (table-preservation)', () => {
    expect(assessTablePreservation(parse('| a | < | 1 |\n| ^ | < | 2 |\n'), 'html')).toMatchObject({ diagnostics: [] })
  })

  it('migrates a 0.1 tree with the span', () => {
    const own = (value: string, span?: string): object =>
      ({ type: 'table_cell', header: false, children: value === '' ? [] : [{ type: 'text', value }], ...(span !== undefined && { span }) })
    const old = { type: 'document', children: [{ type: 'table', rows: [
      { type: 'table_row', cells: [{ ...own('a'), colspan: 2, rowspan: 2 }, own('', 'colspan'), own('1')] },
      { type: 'table_row', cells: [own('', 'rowspan'), own('', 'colspan'), own('2')] },
    ], rowGroups: { headRows: 0, bodies: [{ headRows: 0, bodyRows: 2 }], footRows: 0 } }] }
    expect(treesEqual(migrateTree(old).tree, parse('| a | < | 1 |\n| ^ | < | 2 |\n'))).toBe(true)
  })
})

describe('the layout of continuation rows below both rows (C2-L-020, C2-L-048)', () => {
  const source = '| a | < | 1 |\n+ b | c | d |\n+ e | f | g |\n| ^ | < | 2 |\n+ h | i | j |\n+ k | l | m |\n'

  it('records the row and the column of each fragment', () => {
    const { layout } = parseWithLayout(source)
    validateLayout(layout)
    const [wide] = layout.nodes.flatMap(({ wraps }) => wraps === undefined ? [] : [wraps])
    expect(wide?.map(({ line, row, col }) => [line, row, col]))
      .toEqual([[1, 0, 0], [1, 0, 1], [1, 1, 0], [1, 1, 1], [2, 0, 0], [2, 0, 1], [2, 1, 0], [2, 1, 1]])
  })
})

describe('many rows of marks', () => {
  it('reads and writes back a tall and wide cell', () => {
    const source = `| a | < | < | 1 |\n${'| ^ | < | < | 2 |\n'.repeat(400)}`
    const tree = parse(source)
    expect(format(source)).toBe(source)
    expect(treesEqual(parse(write(tree)), tree)).toBe(true)
  })
})

describe('C2-M-112, C2-X-076: a list table, where a mark joins no wider cell', () => {
  it('drops the row span of a wider cell and writes no mark for the cell beside it (carve-js#7080)', () => {
    const { source, diagnostics } = importDocument('<table><tr><td colspan="2" rowspan="2"><p>a</p><p>z</p></td><td rowspan="2">b</td><td>c</td></tr>' +
      '<tr><td>d</td></tr></table>', { from: 'html', listTable: true })
    expect(source).toBe('::: list-table\n- - a\n\n    z\n\n  - <\n\n  - b\n\n  - c\n- - d\n:::\n')
    expect(diagnostics.map(({ code }) => code)).toEqual(['import-structure-repaired', 'import-structure-repaired'])
  })
})
