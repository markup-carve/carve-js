// carve-js#6998: each column span whose `<` a joined cell takes in has a report (C2-W-117).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const cell = (children: Json[], fields: object = {}): Json =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }], ...fields })
const words = (value: string, fields: object = {}): Json => cell([{ type: 'text', value }], fields)
const link = (fields: object = {}): Json => cell([{ type: 'link', href: 'a`b', children: [{ type: 'text', value: 'x' }] }], fields)
const note = (fields: object = {}): Json => words('`c` ^[n]', fields)
const less = (): Json => ({ type: 'table_cell', header: false, span: 'colspan', children: [] })
const plain = (...values: string[]): Json[] => values.map((value) => words(value))

/** The first line of the source of a table, and each loss as its code, its row, its cell and what is below that. */
function written(columns: number, ...rows: Json[][]): { line: string | undefined, losses: string[] } {
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children: [
      { type: 'table_body', children: rows.map((children) => ({ type: 'table_row', children })) }] }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
  return { line: source.split('\n')[0], losses: diagnostics.map(({ code, path }) =>
    `${code.replace('-unspellable', '')} ${path?.replace('/children/0/children/0/children/', '').replaceAll('children/', '')}`) }
}

describe('carve-js#6998: a column span in a joined cell', () => {
  const line = '| [x](a`b) | < | \\`c\\` ^\\[n] | a\\`b |'
  const below = plain('q', 'r', 's', 't')

  it('reports the count where the tree holds no marks', () => {
    expect(written(4, [link({ colspan: 2 }), note(), words('a`b')], below))
      .toEqual({ line, losses: ['field 0/0/colspan', 'structure 0/1'] })
  })

  it.each([['with', { colspan: 2 }], ['without', {}]])('reports the mark of a span %s a count', (_, fields) => {
    expect(written(4, [link(fields), less(), note(), words('a`b')], below))
      .toEqual({ line, losses: ['field 0/1/span', 'structure 0/2'] })
  })

  it.each([['CC-9465, the count', [link({ colspan: 2 })], ['field 0/0/colspan', 'structure 0/1', 'structure 1/1']],
    ['CC-9466, the mark', [link({ colspan: 2 }), less()], ['field 0/1/span', 'structure 0/2', 'structure 1/1']]])(
    'reports a row beside another joined one: %s', (_, first, losses) => {
      expect(written(4, [...first, note(), words('a`b')], [link(), note(), words('a`b'), words('p')], plain('p', 'q', 'p', 'q')))
        .toEqual({ line, losses })
    })

  it('reports each mark of a wider span, and its count once', () => {
    const wide = [...below, words('u')]
    expect(written(5, [link(), less(), less(), note(), words('a`b')], wide).losses).toEqual(['field 0/1/span', 'field 0/2/span', 'structure 0/3'])
    expect(written(5, [link({ colspan: 3 }), note(), words('a`b')], wide).losses).toEqual(['field 0/0/colspan', 'structure 0/1'])
  })

  it('reports the column span and the row span of one cell', () => {
    expect(written(4, [link({ colspan: 2, rowspan: 2 }), note(), words('a`b')], below).losses)
      .toEqual(['field 0/0/rowspan', 'field 0/0/colspan', 'structure 0/1'])
  })

  it('reports no span whose marks stand behind the joined cell', () => {
    expect(written(4, [link(), note({ colspan: 2 }), words('a`b')], below).losses).toEqual(['structure 0/1'])
    expect(written(4, [link(), note(), words('a`b', { colspan: 2 })], below).losses).toEqual(['structure 0/1'])
  })
})

describe('carve-js#6998: a column span in a cell that is joined without an escape', () => {
  it('reports each mark', () => {
    expect(written(4, [link(), less(), less(), link()]).losses).toEqual(expect.arrayContaining(['structure 0/1', 'field 0/2/span']))
  })

  it('reports no count of a cell that has a report of its own', () => {
    const { losses } = written(4, [link({ colspan: 3 }), link()])
    expect(losses).toContain('structure 0/0')
    expect(losses).not.toContain('field 0/0/colspan')
  })

  it('takes the mark that stands as that of the last joined cell', () => {
    const { line, losses } = written(5, [link(), less(), words('``d'), cell([{ type: 'code', value: 'k' }], { colspan: 2 })])
    expect(line).toBe('| [x](a`b) | < | ``d | `k` | < |')
    expect(losses).toContain('field 0/1/span')
    expect(losses).not.toContain('field 0/3/colspan')
  })

  it('reports no span of a row that reads back with all its marks', () => {
    const { line, losses } = written(5, [link(), words('x'), note({ colspan: 2 }), link()])
    expect(line).toBe('| [x](a`b) | x | \\`c\\` \\^[n] | < | [x](a`b) |')
    expect(losses.filter((loss) => /colspan|span/u.test(loss))).toEqual([])
  })
  it('names each mark on its own in a row with two joins', () => {
    const spans = (losses: string[]): string[] => losses.filter((loss) => loss.endsWith('span'))
    const two = [1, 2, 3, 4].flatMap(() => [link({ colspan: 2 }), less()])
    const below = plain('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h')
    expect(spans(written(8, two, below).losses)).toEqual(['field 0/1/span'])
    expect(spans(written(8, [1, 2, 3, 4].map(() => link({ colspan: 2 })), below).losses)).toEqual(['field 0/0/colspan'])
  })

  it('keeps the report of the mark that an escape does not give back', () => {
    const { losses } = written(6, [link(), less(), words('x'), note(), less(), link()])
    expect(losses).toContain('structure 0/1')
    expect(losses).not.toContain('field 0/4/span')
  })

  it('keeps the report of a mark that joins nothing beside a row with an escape', () => {
    expect(written(3, [less(), words('x'), words('y')], [link(), note(), words('a`b')]).losses).toContain('field 0/0/span')
  })
})
