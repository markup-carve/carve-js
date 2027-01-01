// carve-js#6948: the table repair takes a report back only where the source holds the named thing again, with its value
// (C2-W-117).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const code = (value: string): Json => ({ type: 'code', value })
const comment = (value: string): Json => ({ type: 'comment', form: 'line', value })
const soft: Json = { type: 'soft_break' }
const cell = (children: Json[], fields: object = {}): Json =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }], ...fields })
const row = (...children: Json[]): Json => ({ type: 'table_row', children })
const body = (...children: Json[]): Json => ({ type: 'table_body', children })
const foot: Json = { type: 'table_foot', children: [] }
const covered: Json = { type: 'table_cell', header: false, span: 'rowspan', children: [] }

/** The source of a table, and the place of each loss below the table without its `children` steps. */
function written(columns: number, children: Json[], alignTables = false): { source: string, losses: string[] } {
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode, { alignTables })
  return { source, losses: diagnostics.map((loss) =>
    `${loss.code.split('-')[0]} ${loss.path?.replace('/children/0', '').replaceAll('/children', '')}`) }
}

const x = cell([text('`x`')])
const tick = cell([text('`')])
const ROW = '| \\`x\\` | ` |\n'

describe('carve-js#6948: what stands beside a repaired row', () => {
  it('keeps the report of a comment that loses a blank', () => {
    expect(written(2, [body(row(x, tick)), comment('a ')])).toEqual({ source: `${ROW}%% a\n`, losses: ['field /1/value'] })
  })

  it('reports only the form of a comment that keeps its value', () => {
    expect(written(2, [body(row(x, tick)), { ...comment('a'), form: 'block' }])).toEqual({ source: `${ROW}%% a\n`, losses: ['field /1/form'] })
  })

  it('reports an empty foot', () => {
    expect(written(2, [body(row(tick, x)), foot])).toEqual({ source: '| \\` | \\`x` |\n', losses: ['structure /1'] })
  })

  it('keeps the report of the blank that a cell starts with', () => {
    expect(written(4, [body(row(x, tick, cell([text(' a')]), cell([text('p'), soft, text('q')])))])).toEqual({
      source: '| \\`x\\` | ` | a | p q |\n', losses: ['field /0/0/2/0/0/value', 'structure /0/0/3/0/1'] })
  })

  it('reports the blank of a cell that a code span of the first source takes in', () => {
    const strong = cell([{ type: 'strong', children: [text('s')] }])
    expect(written(4, [body(row(x, cell([text(' #t')]), x, strong))])).toEqual({
      source: '| \\`x\\` | \\#t | \\`x\\` | *s* |\n', losses: ['field /0/0/1/0/0/value'] })
  })

  it('keeps the report of a NUL', () => {
    expect(written(3, [body(row(x, tick, cell([text('a\0b')])))])).toEqual({
      source: '| \\`x\\` | ` | a\uFFFDb |\n', losses: ['field /0/0/2/0/0/value'] })
  })
})

describe('carve-js#6948: a node that only loses a field', () => {
  const mention: Json = { type: 'mention', kind: 'user', target: 'me' }
  it.each<[string, Json, string, string]>([
    ['the alt of an image with a line feed', { type: 'image', src: 'u', alt: 'a\nb' }, '![a b](u)', 'alt'],
    ['the attributes of a mention', { ...mention, attrs: { id: 'z' } }, '@me', 'attrs'],
    ['the language of a mention', { ...mention, lang: 'de' }, '@me', 'lang'],
    ['the direction of a code span', { ...code('v'), dir: 'rtl' }, '`v`', 'dir'],
    ['the direction of a link', { type: 'link', href: 'u', children: [text('x')], dir: 'rtl' }, '[x](u)', 'dir'],
    ['a class with a blank', { type: 'strong', children: [text('x')], attrs: { classes: ['a b'] } }, '*x*{class="a b"}', 'attrs'],
  ])('reports %s, alone and beside a repaired cell', (_, node, source, field) => {
    expect(written(1, [body(row(cell([node])))])).toEqual({ source: `| ${source} |\n`, losses: [`field /0/0/0/0/0/${field}`] })
    // A backtick is escaped where another one stands behind it.
    const before = source.includes('`') ? ROW.replace(' ` ', ' \\` ') : ROW
    expect(written(3, [body(row(x, tick, cell([node])))])).toEqual({
      source: `${before.trimEnd()} ${source} |\n`, losses: [`field /0/0/2/0/0/${field}`] })
  })
})

describe('carve-js#6948: escapes beside a span', () => {
  const rows = body(row(x, cell([text('`')], { rowspan: 2 })), row(cell([code('a'), code('b')]), covered))
  it.each([[false, '| `ab` | ^ |\n'], [true, '| `ab`  | ^ |\n']])('keeps them with a rowspan, alignTables %s', (align, second) => {
    expect(written(2, [rows], align)).toEqual({ source: ROW + second, losses: ['structure /0/1/0/0/1'] })
  })

  it('keeps them beside a comment that is first in the table, with a direction at a cell', () => {
    expect(written(2, [comment('c'), body(row(x, cell([text('`')], { dir: 'rtl' })))]).source).toBe(`%% c\n${ROW}`)
  })
})

it('carve-js#6948: takes back the report of a node that a loss beside it does not touch', () => {
  const blank: Json = { type: 'non_breaking_space' }
  expect(written(2, [body(row(cell([text('`c` ^[n]'), blank]), cell([code('v')])))])).toEqual({
    source: '| \\`c\\` ^\\[n]\u00a0 | `v` |\n', losses: ['structure /0/0/0/0/1'] })
})

describe('carve-js#6948: a loss that no report names before the repair', () => {
  it('keeps the name of a tag that takes in the text behind it, beside its attributes', () => {
    const tag: Json = { type: 'tag', name: 'me', attrs: { id: 'z' } }
    expect(written(2, [body(row(cell([]), cell([tag, text('x\ny')])))])).toEqual({
      source: '| | #mex y |\n', losses: ['field /0/0/1/0/0/attrs', 'field /0/0/1/0/0/name', 'field /0/0/1/0/1/value'] })
  })

  it('names the alt of an image in a cell with an alignment that no table holds', () => {
    const image: Json = { type: 'image', src: 'u', alt: 'a\nb', dir: 'rtl' }
    const cells = [cell([text('\\')]), cell([text('$`m`'), code('a\nb'), image], { valign: 'baseline' }), cell([text('^')])]
    expect(written(3, [body(row(...cells))]).losses).toEqual([
      'field /0/0/1/valign', 'field /0/0/1/0/1/value', 'field /0/0/1/0/2/dir', 'field /0/0/1/0/2/alt'])
  })

  it('names a comment in front of the rows, which stands beside the table', () => {
    expect(written(1, [comment('c'), body(row(cell([soft, text('$`m`')])), row(cell([])))]).losses).toEqual(['structure /0', 'structure /1/0/0/0/0'])
  })
})

describe('carve-js#6948: a loss at a part of the table', () => {
  const attrs = { classes: ['a b'], id: 'k', keyValues: [['d', '1']] }
  it('keeps the attributes of a cell and a row whose class is split', () => {
    expect(written(2, [body(row(cell([text('`x`')], { attrs }), tick))])).toEqual({
      source: '|{#k .a .b d=1} \\`x\\` | ` |\n', losses: ['field /0/0/0/attrs'] })
    expect(written(2, [body({ ...row(x, tick), attrs })])).toEqual({
      source: '| \\`x\\` | ` |{#k .a .b d=1}\n', losses: ['field /0/0/attrs'] })
  })

  it('keeps the attributes of each cell where a code span of the first source takes in a pipe', () => {
    const second = cell([text('`')], { attrs: { id: 'k1', classes: ['a b'] } })
    const third = cell([text('q')], { attrs: { id: 'k2', classes: ['c d'] } })
    expect(written(3, [body(row(x, second, third))])).toEqual({
      source: '| \\`x\\` |{#k1 .a .b} ` |{#k2 .c .d} q |\n', losses: ['field /0/0/1/attrs', 'field /0/0/2/attrs'] })
  })

  it.each<[object, string]>([
    [{ id: 'k', classes: [' '] }, '|{#k} '], [{ classes: ['c d'], keyValues: [['k', 'v\0w']] }, '|{.c .d} '],
  ])('repairs a cell beside the attributes %j', (own, start) => {
    expect(written(2, [body(row(cell([text('`x`')], { attrs: own }), tick))])).toEqual({
      source: ROW.replace('| ', start), losses: ['field /0/0/0/attrs'] })
  })

  it('reports an empty cell that the source does not hold', () => {
    const p = cell([text('p')])
    const link: Json = { type: 'link', href: 'a`b', children: [text('x')] }
    expect(written(3, [body(row(p, p, p), row(cell([link]), cell([]), cell([code('x')])))]).losses).toContain('structure /0/1/1')
  })

  it('repairs a cell with an alignment that no table can hold', () => {
    expect(written(2, [body(row(cell([text('`x`')], { valign: 'baseline' }), tick))])).toEqual({
      source: ROW, losses: ['field /0/0/0/valign'] })
  })

  it('repairs a row behind an empty body and a comment', () => {
    expect(written(2, [body(), comment('c'), body(row(x, tick))]).source).toBe(`{body-rows=0,1}\n%% c\n${ROW}`)
  })

  it('reports only the empty text in a strong', () => {
    expect(written(1, [body(row(cell([{ type: 'strong', children: [text(''), code('x')] }])))])).toEqual({
      source: '| *`x`* |\n', losses: ['field /0/0/0/0/0/0/value'] })
  })
})
