// C2-W-117: a node that loses its own structure and one of its fields is reported for both.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../public/import.ts'

const CELL = '/children/0/children/0/children/0/children/0'
const structure = (path: string): string => `structure-unspellable ${path}`
const field = (path: string): string => `field-unspellable ${path}`
const text = (value: string) => ({ type: 'text', value })
const paragraph = (...children: unknown[]) => ({ type: 'paragraph', children })

/** The source and the losses of a table with one cell. */
function cell(fields: object, ...children: unknown[]): [source: string, losses: string[]] {
  const row = { type: 'table_row', children: [{ type: 'table_cell', header: false, ...fields, children }] }
  const table = { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [row] }] }
  const document = { type: 'document', astVersion: '3.0', children: [table] }
  const { source, diagnostics } = writeWithDiagnostics(document as unknown as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

describe('carve#8763: the loss of a field does not hide the loss of its node', () => {
  it('in a cell of an HTML table with two paragraphs and a vertical alignment', () => {
    const { source, diagnostics } = importDocument('<table><tr><td valign="baseline"><p>a</p><p>b</p></td></tr></table>', { from: 'html' })
    expect(source).toBe('| a b |\n')
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path ?? ''}`)).toEqual([structure(CELL), field(`${CELL}/valign`)])
  })

  it.each<[string, object, unknown[], string, string[]]>([
    ['one field', { valign: 'baseline' }, [paragraph(text('a')), paragraph(text('b'))], '| a b |\n',
      [structure(CELL), field(`${CELL}/valign`)]],
    ['no field', {}, [paragraph(text('a')), paragraph(text('b'))], '| a b |\n', [structure(CELL)]],
    ['a field and one line of text', { valign: 'baseline' }, [{ type: 'cell_paragraph', children: [text('a')] }], '| a |\n',
      [field(`${CELL}/valign`)]],
    ['a text whose line feed a delimited table keeps', {}, [paragraph(text('a\nb'))],
      '{table header-rows=0}\n```csv\n"a\nb"\n```\n', [structure(CELL)]],
    ['a field and a text with a line feed', { valign: 'baseline' }, [paragraph(text('a\nb'))], '| a b |\n',
      [structure(CELL), field(`${CELL}/valign`), field(`${CELL}/children/0/children/0/value`)]],
    ['a text whose carriage return a delimited table does not keep', { scope: 'row' }, [paragraph(text('a\r\nb'))],
      '{table header-rows=0}\n```csv\n"a\r\nb"\n```\n', [structure(CELL), field(`${CELL}/scope`), field(`${CELL}/children/0/children/0/value`)]],
    ['a title with a line feed', { valign: 'baseline' }, [{ type: 'div', title: [text('a\nb')], children: [] }], '| a b |\n',
      [structure(CELL), field(`${CELL}/valign`), field(`${CELL}/children/0/title/0/value`)]],
    ['a group label with a line feed, which is no text of the tree', { valign: 'baseline' }, [{ type: 'code_block', value: 'x', groupLabel: 'g\nh' }],
      '| g h x |\n', [structure(CELL), field(`${CELL}/valign`)]],
    ['a line feed in the second of two texts', { valign: 'baseline' }, [paragraph(text('a'), text('b\nc'))], '| ab c |\n',
      [structure(CELL), field(`${CELL}/valign`), field(`${CELL}/children/0/children/1/value`)]],
    ['an attribute with a line feed', { attrs: { keyValues: [['k', 'a\nb']] } }, [paragraph(text('a')), paragraph(text('b'))],
      '|{k="a b"} a b |\n', [structure(CELL), field(`${CELL}/attrs/keyValues/0/1`)]],
  ])('in a flattened cell with %s', (_, fields, children, source, losses) => {
    expect(cell(fields, ...children)).toEqual([source, losses])
  })

  it('reports nothing in a table that the source does not hold', () => {
    const cells = [{ type: 'table_cell', header: false, valign: 'baseline', children: [paragraph(text('a\nb'))] }]
    const body = { type: 'table_body', children: [{ type: 'table_row', children: cells }] }
    const include = { type: 'include', path: 'x.crv', file: 'x.crv', children: [{ type: 'table', columns: [{ type: 'table_column' }], children: [body] }] }
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [include] } as unknown as DocumentNode)
    expect(source).toBe('{{ x.crv }}\n')
    expect(diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([structure(`${CELL}/children/0`)])
  })

  it('reports no attribute of a cell inside a flattened cell, which is not written at all', () => {
    const inner = { type: 'table_cell', header: false, attrs: { keyValues: [['k', 'a\nb']] }, children: [{ type: 'cell_paragraph', children: [text('z')] }] }
    const body = { type: 'table_body', children: [{ type: 'table_row', children: [inner] }] }
    const [source, losses] = cell({}, { type: 'table', columns: [{ type: 'table_column' }], children: [body] })
    expect(source).toBe('| z |\n')
    expect(losses.filter((loss) => loss.includes('/attrs/'))).toEqual([])
  })

  it('reports a node that lost fields make different for the fields alone', () => {
    const children = [{ type: 'raw_block', format: 'a b', value: 'x' }, { type: 'comment', form: 'block', value: 'c' }]
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as unknown as DocumentNode)
    expect(source).toBe('```=a b\nx\n```\n%%%\nc\n%%%\n')
    expect(diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([field('/children/0/value'), field('/children/0/format')])
  })
})
