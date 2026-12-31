import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { type DocumentNode, parse, type TableColumnNode, writeWithDiagnostics } from '../src/index.ts'

type Column = Omit<TableColumnNode, 'type'>

function tree(columns: Column[], attrs: Record<string, string> = {}): DocumentNode {
  const keyValues = Object.entries(attrs)
  return { type: 'document', astVersion: '3.0', children: [{
    type: 'table', columns: columns.map((column) => ({ type: 'table_column' as const, ...column })),
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: columns.map((_, at) => ({
      type: 'table_cell' as const, header: false,
      children: [{ type: 'cell_paragraph' as const, children: [{ type: 'text' as const, value: `c${at}` }] }],
    })) }] }],
    ...(keyValues.length === 0 ? {} : { attrs: { keyValues } }),
  }] }
}

function written(document: DocumentNode): [string, (string | undefined)[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(parse(source).children.map((node) => node.type)).toEqual(['table'])
  expect(diagnostics.every((entry) => entry.code === 'field-unspellable')).toBe(true)
  return [source, diagnostics.map((entry) => entry.path)]
}

const COLUMNS = ['/children/0/columns']

describe('C2-B-211, C2-B-212, C2-W-117: a column list with an empty entry is left out and reported', () => {
  it.each<[string, Column[], string]>([
    ['widths', [{}, { width: 0.3 }], ''],
    ['aligns', [{}, { align: 'right' }], ''],
    ['valigns', [{}, { valign: 'top' }], ''],
    ['a gap between two entries', [{ width: 0.2 }, {}, { width: 0.3 }], ''],
    ['one key of three', [{ align: 'left', valign: 'top' }, { align: 'right', valign: 'top', width: 0.3 }], '{aligns=left,right valigns=top,top}\n'],
  ])('%s', (_, columns, line) => {
    expect(written(tree(columns))).toEqual([`${line}| ${columns.map((_column, at) => `c${at}`).join(' | ')} |\n`, COLUMNS])
  })

  it('leaves out an entry that `baseline` empties and reports both fields', () => {
    expect(written(tree([{ valign: 'baseline' }, { valign: 'top' }])))
      .toEqual(['| c0 | c1 |\n', [...COLUMNS, '/children/0/columns/0/valign']])
  })

  it('keeps a short list', () => {
    expect(written(tree([{ width: 0.3 }, {}]))).toEqual(['{widths=30}\n| c0 | c1 |\n', []])
  })

  it('C2-W-136: keeps a key of the attributes where the columns make none', () => {
    expect(written(tree([{}, { width: 0.3 }], { widths: 'x' }))).toEqual(['{widths=x}\n| c0 | c1 |\n', COLUMNS])
  })

  it('imports a colgroup whose first column has no width', () => {
    const html = '<table><colgroup><col><col style="width:30%"></colgroup><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>'
    const { source, diagnostics } = importDocument(html, { from: 'html' })
    expect(source).toBe('|= a |= b |\n| 1 | 2 |\n')
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', '/children/0/columns']])
  })
})
