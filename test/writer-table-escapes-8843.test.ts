// carve#8843, carve#8844: a loss in one cell of a pipe table hides neither a missing escape (C2-W-088) nor a lost cell
// (C2-W-117) in another one.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const code = (value: string): Json => ({ type: 'code', value })
const node = (type: string, ...children: Json[]): Json => ({ type, children })
const comment = (form: string, value: string): Json => ({ type: 'comment', form, value })
const soft: Json = { type: 'soft_break' }
const hard: Json = { type: 'hard_break' }
const link: Json = { type: 'link', href: 'a`b', children: [text('x')] }
const note = text('`c` ^[n]')
const NOTE = '\\`c\\` ^\\[n]'

const cell = (children: Json[]): Json => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })
const row = (...cells: Json[]): Json => ({ type: 'table_row', children: cells })

function table(...rows: Json[]): DocumentNode {
  const cells = (rows[0]?.children ?? []) as { colspan?: number }[]
  const columns = cells.flatMap(({ colspan = 1 }) => Array.from({ length: colspan }, () => ({ type: 'table_column' })))
  return { type: 'document', astVersion: '3.0', children: [{
    type: 'table', columns, children: [{ type: 'table_body', children: rows }],
  }] } as unknown as DocumentNode
}

const PLACE = /^\/children\/0\/children\/0\/children\/(\d+)\/children\/(\d+)\/children\/0(.*)$/u

/** The source, and each loss as `row/cell` with the path below the cell paragraph. */
function written(...rows: Json[]): { source: string, losses: string[] } {
  const { source, diagnostics } = writeWithDiagnostics(table(...rows))
  const losses = diagnostics.map(({ path }) => {
    const place = PLACE.exec(path ?? '')
    return place === null ? path ?? '' : `${place[1]}/${place[2]}${place[3]?.replaceAll('/children', '')}`
  })
  return { source, losses }
}

describe('carve#8843: a break at the edge of a cell', () => {
  it('keeps the escapes of its own cell and reports only the break', () => {
    expect(written(row(cell([note, soft]), cell([node('superscript', text('a_b_'), code('v'))]))))
      .toEqual({ source: `| ${NOTE} | {^a_b_\`v\`^} |\n`, losses: ['0/0/1'] })
  })

  it.each<[string, Json[], string, string[]]>([
    ['at the start', [soft, note], NOTE, ['0/0/0']],
    ['at both edges', [soft, text(' '), soft, note, text(' '), soft], NOTE, ['0/0/0', '0/0/2', '0/0/5']],
    ['behind a hard break', [note, hard, soft], `${NOTE}\\ `, ['0/0/2']],
  ])('keeps them with a break %s', (_, content, source, losses) => {
    expect(written(row(cell(content), cell([code('v')])))).toEqual({ source: `| ${source} | \`v\` |\n`, losses })
  })
})

describe('carve#8844: a loss in another cell', () => {
  it.each<[string, Json[], string, string[]]>([
    ['a line feed in a text', [text('a\nb')], 'a b', ['/0/value']],
    ['a line feed in a code span', [code('a\nb')], '`a b`', ['/0/value']],
    ['a lost attribute', [{ ...text('x'), attrs: { id: 'b' } }], 'x', ['/0/attrs']],
    ['a line comment before a text', [text('x'), comment('line', 'q'), text('y')], 'x %% qy', ['/1/value', '/2/value']],
    ['a braced comment that ends early', [text('x'), comment('braced', 'q %} r'), text('y')], 'x{% q %} r %}y', ['/1/value', '/2/value']],
    ['two code spans', [code('a'), code('b')], '`ab`', ['/1']],
  ])('keeps the escapes beside %s', (_, content, source, losses) => {
    expect(written(row(cell([note]), cell([code('v')]), cell(content))))
      .toEqual({ source: `| ${NOTE} | \`v\` | ${source} |\n`, losses: losses.map((loss) => `0/2${loss}`) })
  })

  it('keeps the escapes of a row above one that loses its cells, and reports both cells', () => {
    expect(written(row(cell([note]), cell([code('v')])), row(cell([link]), cell([code('x|y')]))))
      .toEqual({ source: `| ${NOTE} | \`v\` |\n| [x](a\`b) | \`x|y\` |\n`, losses: ['1/0', '1/1/0'] })
  })

  it('reports the cell that a backtick in front takes in', () => {
    expect(written(row(cell([note]), cell([link]), cell([code('x|y')]))).losses).toEqual(expect.arrayContaining(['0/1', '0/2/0']))
  })

  it('escapes the text behind two cells that read as one', () => {
    expect(written(row(cell([link]), cell([code('v')]), cell([note])))).toEqual({
      source: '| [x](a`b) | `v` | \\`c` \\^[n] |\n',
      losses: ['/children/0/columns', '0/0', '/children/0/children/0/children/0/children/1', '0/2/0/value'],
    })
  })

  it('keeps the escapes of each row of a table that begins behind the label of a note', () => {
    const footnote = { type: 'footnote', namespace: 'footnote', key: 'n', children: table(
      row(cell([text('a')]), cell([text('b')])), row(cell([note]), cell([code('v'), soft])),
      row(cell([note, hard, text('q')]), cell([code('v')]))).children }
    const { source, diagnostics } = writeWithDiagnostics({ ...table(), children: [footnote] } as unknown as DocumentNode)
    expect(source).toBe(`[^n]: | a | b |\n  | ${NOTE} | \`v\` |\n  | ${NOTE}\\ | \`v\` |\n  + q | |\n`)
    expect(diagnostics).toHaveLength(1)
  })

  // carve-php#7918
  const body = node('table_body', row(cell([text('`x`')]), cell([text('`')])))
  const scoped = node('table_body', row({ ...cell([text('`x`')]), scope: 'row' }, cell([text('`')])))
  const ROW = '| \\`x\\` | ` |\n'
  it.each<[string, Json[], object, string, string]>([
    ['an empty caption', [body], { caption: node('caption') }, ROW, '/caption'],
    ['a caption with two code spans', [body], { caption: node('caption', node('paragraph', code('a'), code('b'))) },
      `${ROW}^ \`ab\`\n`, '/caption/0/1'],
    ['a caption with a line feed', [body], { caption: node('caption', node('paragraph', text('a\nb'))) },
      `${ROW}^ a\n  b\n`, '/caption/0/0/value'],
    ['an empty foot', [body, node('table_foot')], {}, ROW, '/1'],
    ['a line comment', [comment('line', 'q'), body], {}, `%% q\n${ROW}`, ''],
    ['the scope of a cell', [scoped], {}, ROW, '/0/0/0/scope'],
  ])('keeps the report of %s beside the rows', (_, children, fields, source, loss) => {
    const columns = [{ type: 'table_column' }, { type: 'table_column' }]
    const tree = { ...table(), children: [{ type: 'table', columns, children, ...fields }] } as unknown as DocumentNode
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe(source)
    expect(written.diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual([`/0${loss}`])
  })

  it('names no columns that the source has', () => {
    const broken = cell([text('`c'), soft, text('b')])
    const list = { type: 'definition_list', children: [{ type: 'definition_description', children: [
      node('paragraph', text('i')), ...table(row(broken, cell([text('[a](u) `c')]))).children,
    ] }] }
    const { source, diagnostics } = writeWithDiagnostics({ ...table(), children: [list] } as unknown as DocumentNode)
    expect(source).toBe(': i\n\n  | \\`c b | \\[a](u) `c |\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(
      ['/children/0', '/children/0/children/0/children/1/children/0/children/0/children/0/children/0/children/1'])
  })

  it('counts the cells beside a span as the tree does', () => {
    const wide = { ...cell([text('a')]), colspan: 2 }
    expect(written(row(wide, cell([note, soft]), cell([code('v')])), row(...['b', 'c', 'd', 'e'].map((value) => cell([text(value)])))))
      .toEqual({ source: `| a | < | ${NOTE} | \`v\` |\n| b | c | d | e |\n`, losses: ['0/1/1'] })
  })
})

it('writes a table without a loss as before', () => {
  const source = `| ${NOTE} | \`v\` |\n| a\\ | b |\n+ c | |\n`
  expect(writeWithDiagnostics(parse(source))).toMatchObject({ source, diagnostics: [] })
})
