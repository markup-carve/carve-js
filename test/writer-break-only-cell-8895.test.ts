// C2-W-067, carve#8895: a pipe table cell that holds nothing but soft breaks is written as an empty cell.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, type WriteOptions, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const soft: Json = { type: 'soft_break' }
const cell = (children: Json[], fields: object = {}): Json =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }], ...fields })
const y = cell([text('y')])

/** The source of a table with these rows, and the place of each loss: its row, its cell, the paragraph and its index. */
function written(rows: Json[][], options: WriteOptions = {}): { source: string, losses: string[] } {
  const body = { type: 'table_body', children: rows.map((children) => ({ type: 'table_row', children })) }
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: rows[0]!.map(() => ({ type: 'table_column' })), children: [body] }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode, options)
  return { source, losses: diagnostics.map((loss) =>
    `${loss.code} ${loss.path?.replace('/children/0/children/0', '').replaceAll('/children', '')}`) }
}

describe('carve#8895: a cell of soft breaks alone', () => {
  it.each([
    ['one break', [[cell([soft])]], '| |\n', ['/0/0/0/0']],
    ['one break beside a text', [[cell([soft]), y]], '| | y |\n', ['/0/0/0/0']],
    ['three breaks', [[cell([soft, soft, soft]), y]], '| | y |\n', ['/0/0/0/0', '/0/0/0/1', '/0/0/0/2']],
    ['a header cell', [[cell([soft, soft], { header: true }), y]], '|= | y |\n', ['/0/0/0/0', '/0/0/0/1']],
    ['an aligned cell', [[cell([soft], { align: 'right' }), y]], '|{>} | y |\n', ['/0/0/0/0']],
    ['three cells of two rows', [[cell([soft]), cell([soft])], [cell([soft]), y]], '| | |\n| | y |\n',
      ['/0/0/0/0', '/0/1/0/0', '/1/0/0/0']],
    ['a row that is escaped again', [[cell([soft]), cell([text('`x`')]), cell([text('`')])]], '| | \\`x\\` | ` |\n', ['/0/0/0/0']]
  ])('is empty and reports each break: %s', (_, rows, source, places) => {
    expect(written(rows)).toEqual({ source, losses: places.map((place) => `structure-unspellable ${place}`) })
    expect(writeWithDiagnostics(parse(source))).toMatchObject({ source, diagnostics: [] })
  })

  it('is padded like an empty cell', () => {
    const { source } = written([[cell([soft, soft]), y], [cell([text('b')]), cell([])]], { alignTables: true })
    expect(source).toBe('|   | y |\n| b |   |\n')
  })

  it('leaves the space of a break beside a text', () => {
    expect(written([[cell([soft, text('a')]), cell([text('a'), soft])]]).source).toBe('|  a | a  |\n')
  })
})
