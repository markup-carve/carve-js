// carve#8863: a loss in one row of a table keeps the escapes and the marks of the rows with a row span, and each row span
// that joined cells cut short has a report (C2-W-088, C2-W-117).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const NOTE = '`c` ^[n]'
const LINK: Json = { type: 'link', href: 'a`b', children: [{ type: 'text', value: 'x' }] }

const cell = (children: Json[], fields: object = {}): Json =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }], ...fields })
const words = (value: string, fields: object = {}): Json => cell([{ type: 'text', value }], fields)
const row = (...children: Json[]): Json => ({ type: 'table_row', children })
const link = cell([LINK])
const mark: Json = { type: 'table_cell', header: false, span: 'rowspan', children: [] }
const span = { rowspan: 2 }

/** The source of a table, and each loss as its row, its cell and what is below that. */
function written(columns: number, ...rows: Json[]): { source: string[], losses: string[] } {
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })),
      children: [{ type: 'table_body', children: rows }] }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
  return { source: source.trimEnd().split('\n'), losses: diagnostics.map(({ path }) =>
    path?.replace('/children/0/children/0/children/', '').replaceAll('children/', '') ?? '') }
}

describe('carve#8863: a loss beside a row span', () => {
  it.each([['its marks', [mark]], ['a count alone', []]])('keeps the escapes of the row that starts it, with %s', (_, marks) => {
    const note = (): Json => words(NOTE)
    expect(written(2, row(words(NOTE, span), note()), row(...marks, note()), row(note(), note()), row(link, note()))).toEqual({
      source: [
        '| \\`c\\` ^\\[n] | \\`c\\` ^\\[n] |', '| ^ | \\`c` ^\\[n] |', '| \\`c\\` ^\\[n] | \\`c\\` ^\\[n] |', '| [x](a`b) | \\`c` \\^[n] |'],
      losses: ['3/0/0', '3/1'],
    })
  })

  const joined = ['| [x](a`b) | \\`c\\` ^\\[n] | a\\`b |', '| p | q | ^ |']

  it('reports the joined cell and the mark that its row moves away from', () => {
    expect(written(3, row(link, words(NOTE), words('a`b', span)), row(words('p'), words('q'), mark)))
      .toEqual({ source: joined, losses: ['0/1', '1/2/span'] })
  })

  it('reports the joined cell and the count where the tree holds no marks', () => {
    expect(written(3, row(link, words(NOTE), words('a`b', span)), row(words('p'), words('q'))))
      .toEqual({ source: joined, losses: ['0/1', '0/2/rowspan'] })
  })

  it('reports the mark of a row span without a count', () => {
    expect(written(3, row(link, words(NOTE), words('a`b')), row(words('p'), words('q'), mark)))
      .toEqual({ source: joined, losses: ['0/1', '1/2/span'] })
  })

  it('finds the mark behind a cell that spans columns by its count', () => {
    expect(written(3, row(link, words(NOTE), words('a`b', span)), row(words('p', { colspan: 2 }), mark)).losses).toEqual(['0/1', '1/1/span'])
  })

  it('reports each row that a longer row span loses', () => {
    expect(written(3, row(link, words(NOTE), words('a`b', { rowspan: 3 })), row(words('p'), words('q'), mark), row(words('r'), words('s'), mark)))
      .toEqual({ source: [...joined, '| r | s | ^ |'], losses: ['0/1', '1/2/span', '2/2/span'] })
  })

  it.each(['x', '^'])('reports a cell that is joined in a row where a mark joins nothing, behind the text %s', (first) => {
    const { losses } = written(5, row(link, words('*b*'), words('``d'), words('``d'), cell([LINK], span)),
      row(words(first), words('<'), link, words('p`', span)), row(words('x'), link, words('a`b'), words('``d')))
    expect(losses).toContain('1/3')
  })

  it('reports the marks that a joined cell takes in', () => {
    const { losses } = written(4, row(cell([LINK], span), words('<'), words('`c`'), cell([LINK], span)),
      row(mark, words('`c`', span), words('x', span), mark), row(link, mark, mark, words('`c`')))
    expect(losses).toEqual(expect.arrayContaining(['2/1/span', '2/2/span', '2/3']))
  })

  it('reports the row span of a row that has a joined cell of its own', () => {
    const { losses } = written(4, row(words('<'), words('x', { rowspan: 3 }), link, link),
      row(link, words('`c`'), words('y', span)), row(words('`c`'), link))
    expect(losses).toEqual(expect.arrayContaining(['0/1/rowspan', '0/3', '1/1']))
  })

  it('repairs a table whose only report is the count of a row span', () => {
    const { source, losses } = written(4, row(words('a`b'), words(NOTE, span), link, words('p`', { rowspan: 3 })),
      row(words('`c`', { rowspan: 3 }), words('x', span)), row(words('*b*')), row(words(NOTE), words('a`b'), words(NOTE)))
    expect(source[3]).toBe('| ^ | \\`c\\` ^\\[n] | a\\`b | \\`c\\` ^\\[n] |')
    expect(losses).toContain('0/3')
  })

  it('writes the marks of a row whose cells are written side by side', () => {
    const { source, losses } = written(5, row(words('x'), link, link, link, words('*b*')),
      row(words('``d'), words('``d', span), words('<'), words('y'), words(NOTE, span)), row(words(NOTE), words('*b*'), link))
    expect(source[2]).toBe('| \\`c\\` ^\\[n] | ^ | \\*b* | [x](a`b) | ^ |')
    expect(losses.filter((place) => !place.startsWith('0/'))).toEqual([])
  })
})
