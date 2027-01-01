// carve-js#6998: each column span whose `<` a joined cell takes in has a report (C2-W-117).
import { describe, expect, it } from 'vitest'
import type { TableCellNode, TableNode, TableRowNode } from '../src/ast.ts'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'
import { rowsOf, withoutStandingSpans } from '../src/write-joined-cells.ts'
import { lostColumnMarks, rowLayouts } from '../src/write-spans.ts'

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

  it('reports the column span of a cell whose row span stands, and the columns that its marks add (C2-W-145)', () => {
    expect(written(4, [link({ colspan: 2, rowspan: 2 }), note(), words('a`b')], below).losses)
      .toEqual(['field /0/columns', 'field 0/0/colspan', 'structure 0/1'])
    expect(written(4, [link({ colspan: 2, rowspan: 2 }), note(), words('a`b')], plain('q', 'r')).losses)
      .toEqual(['field 0/0/colspan', 'structure 0/1'])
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

describe('the reports of the cells behind a joined one', () => {
  const below = plain('p', 'q', 'r', 's', 't', 'u', 'v', 'w')
  const joined = ['structure 0/0/0', 'structure 0/1']

  it('names no cell that reads back (CC-9467)', () => {
    expect(written(8, [link({ colspan: 4 }), link(), words('w'), link(), words('w')], below).losses).toEqual(['field 0/0/colspan', ...joined])
    expect(written(5, [link(), link(), words('w'), link(), words('w')], plain('p', 'q', 'r', 's', 't')).losses).toEqual([...joined, 'structure 0/1/0/0'])
  })

  it('names a joined cell in place of one that reads back', () => {
    expect(written(3, [link(), words('`'), words('x`')], plain('p', 'q', 'r')).losses).toEqual([...joined, 'field 0/1/0/0/value'])
  })

  it.each([['count', []], ['mark', [less()]]])('names the cell alone where its column span is a %s', (_, marks) => {
    const row = [link(), words('w', { colspan: 2 }), ...marks, link(), ...plain('w', 'w', 'w')]
    const { losses } = written(7, row, plain('p', 'q', 'r', 's', 't', 'u', 'v'))
    expect(losses).toContain('structure 0/1')
    expect(losses.filter((loss) => loss.endsWith('span'))).toEqual([])
  })

  it('names no mark that stands behind a joined cell', () => {
    expect(written(4, [link(), link({ colspan: 2 }), less(), words('x')], plain('q', 'r', 's', 't')).losses)
      .toEqual(['structure 0/0/0', 'field 0/1', 'structure 0/1/0'])
  })

  it('keeps the report of a cell that gains the row span of another one', () => {
    const { losses } = written(5, [link(), link(), words('r', { rowspan: 2 }), ...plain('v', 'u')], plain('1', '2', '5', '6'))
    expect(losses).toEqual([...joined, 'structure 0/1/0/0', 'field 0/2/rowspan', 'field 0/3/0/0/value'])
  })

  it.each([{ align: 'right' }, { header: true }, { attrs: { id: 'q' } }])('names no field %j that reads back', (fields) => {
    const { losses } = written(5, [link(), link(), words('w'), words('v', fields), words('u')], plain('1', '2', '3', '4', '5'))
    expect(losses).toEqual([...joined, 'structure 0/1/0/0'])
  })

  it('names no cell between two joins', () => {
    const { losses } = written(5, [link(), link(), words('w'), link(), link()], plain('p', 'q', 'r', 's', 't'))
    expect(losses.filter((loss) => loss.includes(' 0/1'))).not.toEqual([])
    expect(losses.filter((loss) => loss.includes(' 0/2'))).toEqual([])
    expect(losses.filter((loss) => loss.includes(' 0/4'))).not.toEqual([])
  })
})

describe('carve-js#7020: the reports of the marks in a joined row', () => {
  const caret = (fields: object = {}): Json => ({ type: 'table_cell', header: false, span: 'rowspan', children: [], ...fields })
  const metadata = { title: [{ type: 'text', value: 'm' }] }
  const spanning = (value: string, rowspan = 2): Json => words(value, { rowspan })
  const joined = (row: number): string[] => [`structure ${row}/0/0`, `field ${row}/1`, `structure ${row}/1/0`]

  it('keeps the report of a `^` that moves below another cell', () => {
    expect(written(3, [...plain('a', 'b'), spanning('c')], [link(), link(), caret()]).losses).toEqual([...joined(1), 'structure 1/2'])
  })

  it('keeps it in a later row of the span', () => {
    expect(written(3, [...plain('a', 'b'), spanning('c', 3)], [...plain('d', 'e'), caret()], [link(), link(), caret()]).losses)
      .toEqual([...joined(2), 'structure 2/2'])
  })

  it('names no `^` that moves with its own cell', () => {
    const { losses } = written(4, [link(), link(), words('w'), spanning('c')], [link(), link(), words('v'), caret()])
    expect(losses.filter((loss) => loss.includes('/3'))).toEqual([])
    expect(losses).toEqual(expect.arrayContaining(['structure 0/1', 'structure 1/1']))
  })

  it.each([{ metadata }, { attrs: { id: 'q' } }, { lang: 'de' }, { align: 'right' }, { header: true }])('names the field %j of a mark that a cell took in', (fields) => {
    const [field = ''] = Object.keys(fields)
    const left = written(4, [link(), words('w', { colspan: 2 }), { ...less(), ...fields }, link()], plain('p', 'q', 'r', 's'))
    expect(left.losses).toEqual(['structure 0/0/0', 'structure 0/1', `field 0/2/${field}`, 'structure 0/3/0/0'])
    const upper = written(4, [...plain('p', 'q', 'r'), spanning('u')], [link(), words('v'), link(), caret(fields)])
    expect(upper.losses).toEqual(expect.arrayContaining([`field 1/3/${field}`, 'field 1/3/span']))
  })

  const tag = cell([{ type: 'tag', name: 'a|b' }])
  const title = { metadata: { title: [{ type: 'text', value: 'a|b' }] } }

  it.each([['a split cell gives its row back the width', [words('c', { rowspan: 2 }), tag]],
    ['its metadata holds a pipe', [words('c', { rowspan: 2, ...title })]]])('names no `^` below its own cell where %s', (_, cells) => {
    const row = [link(), link(), ...cells]
    expect(written(row.length, row, [link(), link(), caret()]).losses).not.toContain('structure 1/2')
  })

  it('keeps the report of a `^` that moves below a cell with the content of its own', () => {
    expect(written(3, [words('a'), words('c'), spanning('c')], [link(), link(), caret()]).losses).toContain('structure 1/2')
  })

  it('keeps the report of the metadata of a `<` behind a joined cell', () => {
    const row = [link(), words('w', { colspan: 2 }), { ...less(), metadata }, link(), ...plain('x', 'y', 'z')]
    expect(written(7, row, plain('p', 'q', 'r', 's', 't', 'u', 'v')).losses)
      .toEqual(['structure 0/0/0', 'structure 0/1', 'field 0/1/0/0/value', 'field 0/2/metadata', 'structure 0/3/0/0'])
  })
})

describe('the reports of the column spans of a joined row', () => {
  const tag = (): Json => cell([{ type: 'tag', name: 'a|b' }])
  const below = plain('p', 'q', 'r', 's', 't', 'u', 'v', 'w')

  it.each([['count', []], ['mark', [less()]]])('leaves out a %s behind a join with a cell that lost a pipe', (_, marks) => {
    const row = [link(), less(), tag(), note(), words('a`b'), words('z', { colspan: 2 }), ...marks, words('w')]
    expect(written(8, row, below)).toEqual({ line: '| [x](a`b) | < | #a | \\`c\\` ^\\[n] | a\\`b | z | < | w |',
      losses: ['field 0/1/span', 'structure 0/2', 'field 0/2/0/0/name', 'structure 0/3'] })
  })

  it('names each mark in a join with a cell that lost a pipe, and none behind it', () => {
    const row = [link(), less(), tag(), less(), note(), words('a`b'), words('z'), less(), words('y'), less()]
    const { losses } = written(10, row, [...below, words('x'), words('y')])
    expect(losses.filter((loss) => loss.endsWith('/span'))).toEqual(['field 0/1/span', 'field 0/3/span'])
  })

  it('names a count once where the source loses more than one of its marks', () => {
    const { line, losses } = written(8, [link({ colspan: 4 }), link(), words('w'), link(), words('w')], below)
    expect(line).toBe('| [x](a`b) | < | < | < | [x](a`b) | w | [x](a`b) | w |')
    expect(losses.filter((loss) => loss.endsWith('span'))).toEqual(['field 0/0/colspan'])
  })

  it('writes a row span below each column that a mark gives, and reports a column that this adds (C2-W-145)', () => {
    const row = [link({ rowspan: 2 }), less(), ...plain('w', 'x', 'y')]
    expect(written(5, row, plain('p', 'q', 'r')).losses).toEqual([])
    expect(written(5, row, plain('p', 'q', 'r', 's')).losses).toEqual(['field /0/columns'])
  })

  it('names a lost row span once, at the count that gives its mark', () => {
    const { losses } = written(3, [...plain('w'), link({ rowspan: 2 }), ...plain('x')], [words('p', { colspan: 2 }), ...plain('q')])
    expect(losses.filter((loss) => loss.endsWith('span'))).toEqual(['field 0/1/rowspan'])
  })

  it('counts the pipes in the attributes of a joined cell', () => {
    const row = [link(), less(), words('x', { attrs: { id: 'a|b' } }), link(), less()]
    expect(written(5, row, plain('p', 'q', 'r', 's', 't')).losses).not.toContain('field 0/4/span')
  })

  it('takes no cell for a joined one where the next one reads the same', () => {
    const row = [words('z'), words('x\n'), words('x'), less(), link(), less(), link()]
    const { losses } = written(7, row, plain('p', 'q', 'r', 's', 't', 'u', 'v'))
    expect(losses).toEqual(['field 0/1/0/0/value', 'structure 0/4/0', 'structure 0/5', 'structure 0/6/0/0'])
  })

  it('leaves out a mark that moved with a row of as many cells', () => {
    const { losses } = written(6, [tag(), words('x'), less(), link(), link(), words('z')],
      [link(), note(), words('a`b'), ...plain('x', 'x', 'x')])
    expect(losses.filter((loss) => loss.endsWith('span'))).toEqual([])
  })

  it('names a lost mark where other cells add as many', () => {
    const named = (name: string): Json => cell([{ type: 'tag', name }])
    const row = [named('a|<|b'), link(), cell([{ type: 'tag', name: 'a|b' }, { type: 'text', value: ' ' }, ...(link()['children'] as Json[]).flatMap(
      ({ children }) => children as Json[])]), named('a|<'), link(), less(), tag(), words('z'), link()]
    const { losses } = written(9, row, [...below, words('y')])
    expect(losses).toContain('field 0/5/span')
  })

  it('names a mark that the escapes of a row join where they give back another one', () => {
    const row = [link(), words('a`1'), less(), words('a`2'), link(), less(), note()]
    const { line, losses } = written(7, row, below.slice(0, 7))
    expect(line).toBe('| [x](a`b) | a\\`1 | < | a\\`2 | [x](a`b) | < | \\`c\\` \\^[n] |')
    expect(losses.filter((loss) => loss.endsWith('span'))).toEqual(['field 0/5/span'])
  })

  const spansOf = (losses: string[]): string[] => losses.filter((loss) => loss.endsWith('span'))

  it('takes no cell in a join for the one behind it that reads the same', () => {
    const row = [link(), words('x'), less(), link(), words('x\n'), less()]
    expect(spansOf(written(6, row, below.slice(0, 6)).losses)).toEqual(['field 0/2/span'])
  })

  it('takes no part of a split cell with more than a mark for one', () => {
    const row = [cell([{ type: 'tag', name: 'a|<b' }]), less(), link(), link()]
    expect(spansOf(written(4, row, [link(), note(), words('a`b'), words('z')], below.slice(0, 4)).losses)).toEqual([])
  })

  it('finds the mark behind a join that lost a pipe between cells that read the same', () => {
    const row = [link(), less(), tag(), words('z'), note(), words('z'), less(), words('z'), words('a`b')]
    expect(spansOf(written(9, row, [...below, words('x')]).losses)).toEqual(['field 0/1/span'])
  })

  it('compares a row once for all of its reports', () => {
    const marks = Array.from({ length: 50 }, less)
    const row = [link(), ...marks, note(), words('a`b')]
    const document = { type: 'document', astVersion: '3.0', children: [
      { type: 'table', columns: row.map(() => ({ type: 'table_column' })), children: [
        { type: 'table_body', children: [{ type: 'table_row', children: row }] }] }] } as unknown as DocumentNode
    const { source, diagnostics } = writeWithDiagnostics(document)
    const read = parse(source) as DocumentNode
    const joined = rowsOf(read)[0]?.row.children[0]
    let reads = 0
    const content = joined?.children ?? []
    Object.defineProperty(joined, 'children', { get: (): TableCellNode['children'] => { reads++; return content } })
    expect(diagnostics.filter(({ path }) => path?.endsWith('/span'))).toHaveLength(marks.length)
    expect(withoutStandingSpans(document, read, diagnostics)).toHaveLength(diagnostics.length)
    expect(reads).toBeLessThan(10)
  })
})

describe('the marks of a written row that its source lost', () => {
  const mark = less()
  const joined = (...values: Json[]): Json => cell(values)
  const code = (value: string): Json => ({ type: 'code', value })
  const lost = (row: Json[], read: Json[]): (number | undefined)[] => {
    const rowOf = (children: Json[]): TableRowNode => ({ type: 'table_row', children }) as unknown as TableRowNode
    const [layout] = rowLayouts({ children: [{ type: 'table_body', children: [rowOf(row)] }] } as unknown as TableNode)
    return layout === undefined ? [] : lostColumnMarks(layout, rowOf(read)).map(({ place }) => place)
  }
  const [a, b, x, z] = plain('a', 'b', 'x', 'z') as [Json, Json, Json, Json]
  const pipe = cell([{ type: 'tag', name: 'a|b' }])

  it('finds the cells behind a join that holds as many pipes as the joined cells lost', () => {
    const row = [pipe, b, z, mark, a, mark, x]
    expect(lost(row, [joined({ type: 'tag', name: 'a' }, code('q')), z, mark, joined(code('a | < | x'))])).toEqual([5])
  })

  it('takes a mark that a split cell adds for none of the row', () => {
    const split = cell([{ type: 'tag', name: 'a|<|c' }])
    expect(lost([split, a, mark, b], [cell([{ type: 'tag', name: 'a' }]), mark, words('c'), joined(code('a | < | b'))])).toEqual([2])
  })

  it('keeps the marks beside a cell that both rows hold', () => {
    expect(lost([a, mark, pipe, mark, mark, z], [a, mark, joined({ type: 'tag', name: 'a' }), b, mark, mark, z])).toEqual([])
  })

  it('counts the marks of a head row that a joined cell holds', () => {
    expect(lost([z, mark, a, mark, b, mark, x], [z, mark, joined(code('a |= < |= b')), mark, x])).toEqual([3])
  })

  it('names a lost mark in a row where one cell adds a mark and another loses one', () => {
    const loses = cell([{ type: 'tag', name: 'a|<' }, { type: 'text', value: ' b' }])
    const adds = cell([{ type: 'tag', name: 'a|' }, { type: 'text', value: ' <' }])
    const read = [z, joined({ type: 'tag', name: 'a' }), words('< b'), joined(code('a | < | < | b')), words('#a'), mark]
    expect(lost([z, loses, a, mark, mark, b, adds], read)).toEqual([3, 4])
  })

  it('takes no mark of a split cell for one that a join took in where the row has as many cells', () => {
    const adds = cell([{ type: 'tag', name: 'a|<|b' }])
    const read = [z, joined(code('a | < | x')), joined({ type: 'tag', name: 'a' }), mark, b]
    expect(lost([z, a, cell([{ type: 'tag', name: 'q|<' }]), mark, adds], read)).toEqual([3])
  })

  it('takes no other `<` of a text with a pipe for a mark', () => {
    const [less, held] = plain('x < y | w', '| < | r') as [Json, Json]
    expect(lost([z, less, mark, held, a, b], [z, less, mark, held, joined(code('a | b'))])).toEqual([])
  })

  it.each(['\t<', '=<', '= <'])('counts the mark that the text %j gives behind a pipe', (value) => {
    const adds = cell([{ type: 'tag', name: 'a|' }, { type: 'text', value }])
    expect(lost([z, adds, a, mark, b], [z, words('#a'), mark, joined(code('a | < | b'))])).toEqual([3])
  })

  it('keeps the marks around a split cell that lost a part of its own', () => {
    const split = cell([{ type: 'tag', name: 'a|<|<|b' }])
    expect(lost([a, mark, split, z, mark, b], [a, mark, cell([{ type: 'tag', name: 'a' }]), mark, z, mark, b])).toEqual([])
  })
})

describe('a row with spans whose cells stand at their places', () => {
  const caret: Json = { type: 'table_cell', header: false, span: 'rowspan', children: [] }

  it.each([{ type: 'tag', name: 'a|b' }, { type: 'mention', target: 'a|b', kind: 'user' }])('names no `<` behind a cut $type', (node) => {
    expect(written(3, [cell([node], { colspan: 2 }), less(), words('w')]).losses)
      .toEqual([`field 0/0/0/0/${node.type === 'tag' ? 'name' : 'target'}`])
  })

  it('names no text of the row below a lost row span', () => {
    expect(written(3, [words('x', { rowspan: 2 }), less(), words('w')], [caret, ...plain('p', 'q')]).losses)
      .toEqual(['field 0/0/rowspan', 'field 1/0/span'])
  })

  it('names no cell whose `<` marks have no count, behind joined cells', () => {
    expect(written(5, [link(), link(), words('w'), less(), words('z')], plain('p', 'q', 'r', 's', 't')).losses)
      .toEqual(['structure 0/0/0', 'structure 0/1', 'structure 0/1/0/0'])
  })
})
