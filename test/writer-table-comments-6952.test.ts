// carve-js#6952: beside a table row that is written again, a report names exactly what the source does not give back
// (C2-W-117).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const code = (value: string, fields: object = {}): Json => ({ type: 'code', value, ...fields })
const comment = (value: string): Json => ({ type: 'comment', form: 'line', value })
const emphasis = (children: Json[], fields: object = {}): Json => ({ type: 'emphasis', children, ...fields })
const soft: Json = { type: 'soft_break' }
const nbsp: Json = { type: 'non_breaking_space', dir: 'rtl' }
const cell = (...children: Json[]): Json => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })
const row = (...children: Json[]): Json => ({ type: 'table_row', children })
const body = (...children: Json[]): Json => ({ type: 'table_body', children })
const caption = (...children: Json[]): object => ({ caption: { type: 'caption', children: [{ type: 'paragraph', children }] } })

/** The source of a table, and the place of each loss below the table without its `children` steps. */
function written(columns: number, children: Json[], fields: object = {}): { source: string, losses: string[] } {
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children, ...fields }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
  return { source, losses: diagnostics.map((loss) =>
    `${loss.code.split('-')[0]} ${loss.path?.replace('/children/0', '').replaceAll('/children', '')}`) }
}

const x = cell(text('`x`'))

describe('carve-js#6952: a report of something that the source holds', () => {
  it('names the direction of a link and not the link, beside a lost emphasis', () => {
    const link = { type: 'link', href: 'a`b', children: [text('x')], dir: 'rtl' }
    const { source, losses } = written(2, [body(row(cell(link), cell(emphasis([code('`z')], { dir: 'rtl' }))))])
    expect(source).toBe('| [x](a`b) | /`` `z``/ |\n')
    expect(losses).toContain('field /0/0/0/0/0/dir')
    expect(losses).not.toContain('structure /0/0/0/0')
    expect(losses).not.toContain('structure /0/0/0/0/0')
  })

  it('names the comment and the break and not the table', () => {
    expect(written(2, [comment('c'), body(row(x, cell(text('a'), soft, text('b'))))])).toEqual({
      source: '%% c\n| \\`x\\` | a b |\n', losses: ['structure /0', 'structure /1/0/1/0/1'] })
  })
})

describe('carve-js#6952: a whole node reported for a part of it', () => {
  it('names the value of a text and the comment', () => {
    expect(written(1, [comment('c'), body(row(cell(text('a\0b'))))])).toEqual({
      source: '%% c\n| a\0b |\n', losses: ['structure /0', 'field /1/0/0/0/0/value'] })
  })

  it('names a class that no cell can have', () => {
    const bad = { ...cell(text('a')), attrs: { classes: ['a b'] } }
    expect(written(1, [comment('c'), body(row(bad))])).toEqual({
      source: '%% c\n|{class="a b"} a |\n', losses: ['structure /0', 'field /1/0/0/attrs'] })
  })

  it('names the alt of an image and not the content of its cell', () => {
    const image = { type: 'image', src: 'u', alt: 'a\nb' }
    const link = { type: 'link', href: 'a`b', children: [text('t')] }
    expect(written(2, [body(row(cell(image, link), x))]).losses).toEqual(
      ['field /columns', 'field /0/0/0/0/0/alt', 'structure /0/0/1'])
  })

  it('names the lost field in a caption', () => {
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], caption(code('v', { dir: 'rtl' })))).toEqual({
      source: '%% c\n| a |\n^ `v`\n', losses: ['structure /0', 'field /caption/0/0/dir'] })
  })
})

describe('carve-js#6952: a comment that stands in front of the table in the source', () => {
  it.each([
    ['a soft break', [text('a'), soft, text('b')], '| a b |', 'structure /1/0/0/0/1'],
    ['a leading blank', [text(' a')], '|  a |', 'field /1/0/0/0/0/value'],
    ['the direction of a no-break space', [nbsp, text('a')], '| \\ a |', 'field /1/0/0/0/0/dir']
  ])('is reported beside %s', (_, content, line, loss) => {
    expect(written(1, [comment('c'), body(row(cell(...content)))])).toEqual({
      source: `%% c\n${line}\n`, losses: ['structure /0', loss] })
  })

  it('is reported without the blank that its value loses', () => {
    expect(written(1, [comment('c '), body(row(cell(text('a'), soft, text('b'))))]).losses).toEqual(['structure /0', 'structure /1/0/0/0/1'])
  })

  it('is reported for each of two comments beside a comment behind the rows', () => {
    expect(written(1, [comment('c'), comment('d'), body(row(cell(text('a')))), comment('e ')])).toEqual({
      source: '%% c\n%% d\n| a |\n%% e\n', losses: ['structure /0', 'structure /1', 'field /3/value'] })
  })

  it('stands for a report of the table where nothing else is lost', () => {
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], caption(text('v')))).toEqual({
      source: '%% c\n| a |\n^ v\n', losses: ['structure '] })
  })
})

describe('carve-js#6952: a whole node is reported without its fields', () => {
  it('reports a mention that the text in front takes in', () => {
    expect(written(1, [body(row(cell(text('@me{% z'), { type: 'mention', kind: 'user', target: 'me', dir: 'rtl' })))])).toEqual({
      source: '| \\@me{% z@me |\n', losses: ['structure /0/0/0/0/1'] })
  })

  it('reports a mention that is lost with a line feed in its attributes', () => {
    const mention = { type: 'mention', kind: 'user', target: 'me', attrs: { keyValues: [['k', 'a\nb']] } }
    expect(written(1, [body(row(cell(text('@me{% z'), mention)))]).losses).toEqual(['structure /0/0/0/0/1'])
  })

  it('reports each field of a no-break space, which hosts none, also beside the space at the end of a cell', () => {
    expect(written(1, [body(row(cell(text('a'), nbsp)))])).toEqual({
      source: '| a\u00a0 |\n', losses: ['structure /0/0/0/0/1', 'field /0/0/0/0/1/dir'] })
  })

  it('reports a soft break with attributes', () => {
    expect(written(1, [body(row(cell(text('a'), { ...soft, attrs: { id: 'z' } }, text('b'))))])).toEqual({
      source: '| a b |\n', losses: ['structure /0/0/0/0/1'] })
  })

  it('reports a soft break that stands alone in its cell and has a direction', () => {
    expect(written(2, [body(row(cell(text('_u_')), cell({ ...soft, dir: 'rtl' })))])).toEqual({
      source: '| \\_u_ | |\n', losses: ['structure /0/0/1/0/0'] })
  })

  it('reports a comment in front of the rows that also loses a blank', () => {
    expect(written(1, [comment('a '), body(row(cell(text('<'))), row(cell(text('a '), text(' '), text('`x`'))))])).toEqual({
      source: '%% a\n| \\< |\n| a  \\`x\\` |\n', losses: ['structure /0'] })
  })

  it('still reports the field of a no-break space that stands in the source', () => {
    expect(written(1, [body(row(cell(text('a'), nbsp, text('b'))))])).toEqual({ source: '| a\\ b |\n', losses: ['field /0/0/0/0/1/dir'] })
  })
})

describe('carve-js#6952: a text loss beside a line feed in an attribute', () => {
  const key = code('c', { attrs: { keyValues: [['k', 'a\nb']] } })

  it.each([['a blank', ' a '], ['a NUL', 'a\0 ']])('names the text of two that loses %s', (_, value) => {
    expect(written(1, [body(row(cell(text(value), text('b'), key)))]).losses).toEqual(
      ['field /0/0/0/0/0/value', 'field /0/0/0/0/2/attrs/keyValues/0/1'])
  })
})

describe('carve-js#6952: what is lost beside a comment in front of the rows', () => {
  const lines = [comment('c'), body(row(cell(soft)))]
  const link: Json = { type: 'link', href: 'a b', children: [text('hi')] }

  it('names the columns that the rows do not give back', () => {
    expect(written(2, lines)).toEqual({
      source: '%% c\n| |\n', losses: ['field /columns', 'structure /0', 'structure /1/0/0/0/0'] })
  })

  it.each([
    ['alone', [link], '[hi](a b)', 'structure /caption/0/0'],
    ['between texts', [text('x '), link, text(' y')], 'x [hi](a b) y', 'structure /caption/0/1']
  ])('names a link of the caption that reads back as text, %s', (_, content, line, loss) => {
    expect(written(1, lines, caption(...content))).toEqual({
      source: `%% c\n| |\n^ ${line}\n`, losses: ['structure /0', 'structure /1/0/0/0/0', loss] })
  })

  const span: Json = { type: 'span', children: [text(' a ')], attrs: { classes: ['q'] } }
  const styled: Json = { ...soft, dir: 'rtl', attrs: { classes: ['x'] } }

  it('names a lost form of the caption without what stands in it', () => {
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], caption(text('[k]'), span, styled))).toEqual({
      source: '%% c\n| a |\n^ \\[k][ a ]{.q}\n', losses: ['structure /0', 'structure /caption/0/2'] })
  })

  it.each([
    ['at the end', [text('w'), soft], ['1']],
    ['with fields at the end', [text('w'), styled], ['1']],
    ['at the start', [styled, text('w')], ['0']],
    ['at the end, twice', [text('w'), styled, soft], ['1', '2']]
  ])('names a break of the caption %s', (_, content, places) => {
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], caption(...content))).toEqual({
      source: '%% c\n| a |\n^ w\n', losses: ['structure /0', ...places.map((at) => `structure /caption/0/${at}`)] })
  })

  it('names a link that reads as text and not its content, beside another link', () => {
    const tree = { type: 'document', astVersion: '3.0', children: [
      { type: 'table', columns: [{ type: 'table_column' }], children: lines, ...caption(text('[k][] '), { ...link, children: [text('$`m`')] }) },
      { type: 'link_reference_definition', namespace: 'link', key: 'k', href: '/u' }] }
    const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
    expect(source).toBe('%% c\n| |\n^ \\[k][] [$\\`m`](a b)\n\n[k]: /u\n')
    expect(diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual(
      ['/0/0', '/0/1/0/0/0/0', '/0/caption/0/1'])
  })

  it('names each field of a break that stands in the caption', () => {
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], caption(text('v'), styled, text('w'))).losses).toEqual(
      ['structure /0', 'field /caption/0/1/attrs', 'field /caption/0/1/dir'])
  })

  it('keeps the escapes of a caption whose text reads as math', () => {
    const { source, losses } = written(1, lines, caption(text('$`m`')))
    expect(source).toBe('%% c\n| |\n^ $\\`m`\n')
    expect(losses).toEqual(['structure /0', 'structure /1/0/0/0/0'])
  })

  it('keeps the escapes of a caption text beside a form that holds a code', () => {
    const fields = caption(text('`w`'), emphasis([code('v')]))
    expect(written(1, [comment('c'), body(row(cell(text('a'))))], fields)).toEqual(
      { source: '%% c\n| a |\n^ \\`w\\`/`v`/\n', losses: ['structure '] })
    expect(written(1, lines, fields)).toEqual(
      { source: '%% c\n| |\n^ \\`w\\`/`v`/\n', losses: ['structure /0', 'structure /1/0/0/0/0'] })
  })

  it('keeps the escapes of a cell text beside a code, where the next cell loses its comment', () => {
    const cells = [cell(text('``[z](u)`w`'), code('v`')), cell(comment('k'), text('`')), cell(code('e'))]
    expect(written(3, [comment('c'), body(row(...cells))]).source).toBe(
      '%% c\n| \\`\\`\\[z](u)\\`w\\```v` `` | %% k\\` | `e` |\n')
  })

  it.each([
    ['without a comment in front', [], ''],
    ['with a comment in front', [comment('c')], '%% c\n']
  ])('keeps the cell behind a comment and a backtick, %s', (_, lead, start) => {
    const cells = [cell(text('a')), cell(comment('k'), text('`')), cell(code('e'))]
    expect(written(3, [...lead, body(row(...cells))]).source).toBe(start + '| a | %% k\\` | `e` |\n')
  })

  it.each([
    ['without a comment', cell(text('``'), soft)],
    ['with a comment', cell(comment('k'), text('``'))]
  ])('keeps the cells of the other rows as they are there, %s', (_, second) => {
    const link: Json = { type: 'link', href: 'a`b', children: [text('x')] }
    const rows = [row(cell(comment('k'), text('`')), cell(code('e'), text('z'))), row(cell(link), second), row(cell(link), cell(text('``'), soft))]
    const { children } = parse(written(2, [body(...rows)]).source)
    expect(JSON.stringify(children).match(/"type":"table_cell"/gu)).toHaveLength(6)
  })

  it('keeps the cells of the other rows behind an include with a table', () => {
    const link: Json = { type: 'link', href: 'a`b', children: [text('x')] }
    const table = (...rows: Json[]): Json => ({ type: 'table', columns: [{ type: 'table_column' }, { type: 'table_column' }], children: [body(...rows)] })
    const included = { type: 'include', path: 'a.crv', file: 'a.crv', children: [table(row(cell(text('p')), cell(text('q'))))] }
    const own = table(row(cell(comment('k'), text('`')), cell(code('e'))), row(cell(link), cell(comment('k'), text('``'))))
    const tree = { type: 'document', astVersion: '3.0', children: [included, own] } as unknown as DocumentNode
    expect(JSON.stringify(parse(writeWithDiagnostics(tree).source)).match(/"type":"table_cell"/gu)).toHaveLength(4)
  })

  it('keeps the cell behind a comment beside a row of blocks', () => {
    const block: Json = { type: 'table_cell', header: false, children: [{ type: 'code_block', value: 'q\n' }] }
    const { source } = written(2, [body(row(cell(comment('k'), text('`')), cell(code('e'))), row(block, block))])
    expect(source.split('\n')[0]).toBe('| %% k\\` | `e` |')
  })

  it('names an emphasis of the caption that is lost beside an empty text', () => {
    expect(written(1, [body(row(cell(text('a'))))], caption(emphasis([code('z'), text('')])))).toEqual({
      source: '| a |\n^ /`z`/\n', losses: ['structure /caption/0/0', 'structure /caption/0/0/1'] })
  })
})

describe('carve-js#6952: cells that read as one', () => {
  const link: Json = { type: 'link', href: 'a`b', children: [] }

  it('names the cells of a table that carries source ranges', () => {
    const pos = { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2, startOffset: 5, endOffset: 9 }
    const second = { ...cell(text('`'), comment('q'), text('`')), pos }
    expect(written(2, [body(row(cell(link), second))], { pos }).losses.slice(0, 2)).toEqual(['field /columns', 'structure /0/0/1'])
  })

  it('names each of two equal cells by its own place', () => {
    const same = cell(text('s'))
    const list = (...children: Json[]): Json => ({ type: 'definition_list', children: [{ type: 'definition_description', children }] })
    const table = (columns: number, ...rows: Json[]): Json => ({
      type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children: [body(...rows)] })
    const tree = { type: 'document', astVersion: '3.0', children: [
      list(table(1, row(cell(text('a'))), row(cell(text('b'))))),
      table(4, row(same, cell(link), same, cell(text('x`')))),
      list({ type: 'paragraph', children: [text('``[z](u)`c`')] })] }
    expect(writeWithDiagnostics(tree as unknown as DocumentNode).diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual(
      ['/0', '/1/columns', '/1/0/0/2', '/1/0/0/3', '/2'])
  })
})

describe('carve-js#6952: fields that are lost beside a comment in front', () => {
  const lines = [comment('c'), body(row(cell(soft)))]
  const beside = ['structure /0', 'structure /1/0/0/0/0']
  const values: [string, unknown][] = [['lang', 'de'], ['dir', 'rtl'], ['attrs', { id: 'q' }]]

  it.each(values)('names the columns where one has the field %s', (field, value) => {
    expect(written(1, lines, { columns: [{ type: 'table_column', [field]: value }] })).toEqual(
      { source: '%% c\n| |\n', losses: ['field /columns', ...beside] })
  })

  it.each(values)('names the field %s of the paragraph of the caption', (field, value) => {
    const paragraph = { type: 'paragraph', children: [text('v')], [field]: value }
    expect(written(1, lines, { caption: { type: 'caption', children: [paragraph] } })).toEqual(
      { source: '%% c\n| |\n^ v\n', losses: [...beside, `field /caption/0/${field}`] })
  })

  it.each(values)('names the field %s of a comment behind the rows', (field, value) => {
    expect(written(1, [...lines, { ...comment('e'), [field]: value }])).toEqual(
      { source: '%% c\n| |\n%% e\n', losses: [...beside, `field /2/${field}`] })
  })

  it('names the value of a code with a NUL', () => {
    expect(written(1, lines, caption(code('a\0b'))).losses).toEqual([...beside, 'field /caption/0/0/value'])
    expect(written(2, [comment('c'), body(row(cell(code('a\0b')), cell(soft)))]).losses).toContain('field /1/0/0/0/0/value')
  })

  it('names a lost link and not the one in it, which stands', () => {
    const inner = { type: 'link', href: 'v', children: [text('in')] }
    const outer = { type: 'link', href: 'u b', children: [inner] }
    expect(written(1, lines, caption(outer))).toEqual(
      { source: '%% c\n| |\n^ [[in](v)](u b)\n', losses: [...beside, 'structure /caption/0/0'] })
    expect(written(1, [comment('c'), body(row(cell(outer)))]).losses).toEqual(beside)
  })

  it('names no comment of a table in a list that is lost itself', () => {
    const same = body(row(cell(text('a'))))
    const table = { type: 'table', columns: [{ type: 'table_column' }], children: [comment('c'), same, comment('e'), same, comment('f')] }
    const list = { type: 'definition_list', children: [{ type: 'definition_description', children: [table] }] }
    const tree = { type: 'document', astVersion: '3.0', children: [list] }
    expect(writeWithDiagnostics(tree as unknown as DocumentNode).diagnostics.map(({ path }) => path)).toEqual(['/children/0'])
  })
})
