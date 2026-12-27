// carve-js#6952: beside a lossy row, a report stays only where the source lacks the named thing, and names the part that
// it lacks (C2-W-117). A blank at the end of a cell is no loss (C2-W-151).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const code = (value: string, fields: object = {}): Json => ({ type: 'code', value, ...fields })
const comment = (value: string, fields: object = {}): Json => ({ type: 'comment', form: 'line', value, ...fields })
const inline = (type: string, ...children: Json[]): Json => ({ type, children })
const link = (href: string, children: Json[] = [], fields: object = {}): Json => ({ type: 'link', href, children, ...fields })
const image: Json = { type: 'image', src: 'u', alt: 'a\nb' }
const row = (...cells: Json[][]): Json => ({ type: 'table_row', children: cells.map((children) =>
  ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })) })
const body = (...children: Json[]): Json => ({ type: 'table_body', children })
const braced = { form: 'braced' }
const rightToLeft = { dir: 'rtl' }
const id = { attrs: { id: 'z' } }

const document = (...children: Json[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children }) as unknown as DocumentNode
const table = (columns: number, ...rows: Json[]): Json =>
  ({ type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children: [body(...rows)] })

/** The source of a table, and the place of each loss below the table without its `children` steps. */
function written(columns: number, children: Json[], ...caption: Json[]): [string, string[]] {
  const own = caption.length === 0 ? {} : { caption: { type: 'caption', children: [inline('paragraph', ...caption)] } }
  const tree = { type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children, ...own }] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
  return [source, diagnostics.map((loss) =>
    `${loss.code.split('-')[0]} ${loss.path?.replace('/children/0', '').replaceAll('/children', '')}`)]
}

describe('carve-js#6952: a comment in front of the rows', () => {
  it('names the comment and not the whole table beside a loss in a cell', () => {
    expect(written(1, [comment('z'), body(row([{ type: 'soft_break' }]))])).toEqual([
      '%% z\n|   |\n', ['structure /0', 'structure /1/0/0/0/0']])
  })

  it('names the comment beside the field of a cell', () => {
    expect(written(1, [comment('z'), body(row([text('@m'), { type: 'mention', kind: 'user', target: 'me', ...rightToLeft }]))])).toEqual([
      '%% z\n| \\@m@me |\n', ['structure /0', 'structure /1/0/0/0/1']])
  })

  it('names a class with a blank of the table behind it', () => {
    const tree = { type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: [{ type: 'table_column' }],
      attrs: { classes: ['a b'] }, children: [comment('\n'), body(row())] }] }
    expect(writeWithDiagnostics(tree as unknown as DocumentNode).diagnostics.map(({ path }) => path)).toContain('/children/0/attrs')
  })

  it('names a row without cells, which reads as one with an empty cell', () => {
    expect(written(1, [comment('c'), body(row()), comment('c ')])).toEqual([
      '%% c\n||\n%% c\n', ['structure /0', 'structure /1/0', 'field /2/value']])
  })
})

describe('carve-js#6952: forms that stand in the source', () => {
  it('takes back the report of a link beside a lost direction', () => {
    expect(written(2, [body(row([link('a`b', [], rightToLeft)], [code('z')]))])).toEqual([
      '| [](a`b) | `z` |\n', ['field /columns', 'field /0/0/0/0/0/dir', 'structure /0/0/1']])
  })

  it('names only the comment that a span holds with another value', () => {
    expect(written(4, [body(row([text('`x`')], [text('`')], [inline('span', comment('%}', braced)), { type: 'raw_inline', format: 'html', value: '>' }], [text('`')]))])).toEqual([
      '| \\`x\\` | \\` | [{%%} %}]{}`>`{=html} | \\` |\n', ['field /0/0/2/0/0/0/value']])
  })

  it('takes back the report of a text behind an image that loses its line feed', () => {
    expect(written(2, [body(row([text('``')], [inline('highlight', image, text('`` ` ``'))]))])).toEqual([
      '| \\`\\` | {=![a b](u)\\`\\` \\` \\`\\`=} |\n', ['field /0/0/1/0/0/0/alt']])
  })

  it('takes back the report of a text in front of a note', () => {
    expect(written(1, [comment('d'), body(row([inline('strong', text('`` ` ``'), inline('inline_footnote', link('a b')))]))])).toEqual([
      '%% d\n| *\\`\\` ` ``^[[](a b)]* |\n', ['structure /0', 'structure /1/0/0/0/0/1/0']])
  })

  it('reports a row by its own loss, where a comment ends the group', () => {
    expect(written(1, [body(row([{ type: 'non_breaking_space', ...id }])), comment('c'), body(row([text('a')]))])).toEqual([
      '{body-rows=1,1}\n| \\  |\n%% c\n| a |\n', ['structure /0/0/0/0/0', 'field /0/0/0/0/0/attrs', 'structure /1']])
  })

  it('takes back the report of a cell beside its text', () => {
    expect(written(3, [body(row([link('a`b')], [text('`')], [text('x`')]))])).toEqual([
      '| [](a`b) | \\` | x` |\n', ['field /columns', 'structure /0/0/0/0', 'field /0/0/1/0/0/value', 'structure /0/0/2']])
  })
})

describe('carve-js#6952: nodes that do not stand in the source', () => {
  it('names a lost node once, without its fields', () => {
    expect(written(2, [body(row([comment('q'), { type: 'mention', kind: 'user', target: 'me', ...id }], [text('w')]))])).toEqual([
      '| %% q@me | w |\n', ['field /0/0/0/0/0/value', 'structure /0/0/0/0/1']])
  })

  it('names a comment and the text it takes in by their values', () => {
    expect(written(2, [body(row([text('`c`'), comment('q'), text('`c')], [text('`')]))])).toEqual([
      '| \\`c\\` %% q\\`c | ` |\n', ['field /0/0/0/0/1/value', 'field /0/0/0/0/2/value']])
  })

  it('names the cells that a backtick in a target joins', () => {
    expect(written(3, [body(row([link('a`b')], [text('`'), comment('q'), text('`')]))])).toEqual([
      '| [](a`b) | \\` %% q\\` |\n', ['field /columns', 'structure /0/0/1', 'field /0/0/1/0/1/value', 'field /0/0/1/0/2/value']])
  })

  it('names no cell below a reported block', () => {
    const rows = [row([text('$`m`')], [text('``[z](u)`c`')]), row([link('a`b', [text('c` d')])], [inline('strong', text('`c` ^[n]'))])]
    const table = { type: 'table', columns: [{ type: 'table_column' }, { type: 'table_column' }], children: [body(...rows)] }
    const list = inline('definition_list', inline('definition_description', table))
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [list] } as unknown as DocumentNode)
    expect(source).toBe(': | $\\`m\\` | \\`\\`\\[z](u)\\`c\\` |\n  | [c\\` d](a`b) | *\\`c\\` ^\\[n]* |\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0'])
  })

  it('names no cell below a reported block beside another table', () => {
    const joined = table(2, row([link('a`b')], [text('`'), comment('q'), text('`')]))
    const list = inline('definition_list', inline('definition_description', inline('paragraph', text('x')), joined))
    const values = ['/children/0', '/1/children/0/children/0/children/1/children/0/children/1/value',
      '/1/children/0/children/0/children/1/children/0/children/2/value']
    const { diagnostics } = writeWithDiagnostics(document(list, table(1, row([text('a')]))))
    expect(diagnostics.map(({ path }) => path?.replace('/children/0/children/0/children/1', '/1'))).toEqual(values)
  })

  it('escapes a backtick beside the table of an include', () => {
    const include = { type: 'include', path: 'x.crv', file: 'x.crv', children: [table(1, row([text('a')]))] }
    const fenced = inline('paragraph', text('``[z](u)`c`'), { type: 'soft_break' })
    const { source } = writeWithDiagnostics(document(include, table(1, row([text('b')])), fenced))
    expect(source).toBe('{{ x.crv }}\n\n| b |\n\n\\`\\`\\[z](u)\\`c\\`\n')
  })

  it('names an empty group beside a lost node in a cell', () => {
    const foot = { type: 'table_foot', children: [] }
    expect(written(3, [body(row([text('`'), inline('small_caps', text('*q*'))], [text('`')])), foot])).toEqual([
      '| \\`\\*q* | ` |\n', ['field /columns', 'structure /0/0/0/0/1', 'structure /1']])
  })

  it('names a lost comment without its attributes', () => {
    expect(written(1, [body(row([inline('emphasis', comment(' ')), comment('}', { ...braced, attrs: { classes: ['a b'] } })]))])).toEqual([
      '| {/ %%/}{% } %} |\n', ['structure /0/0/0/0/0', 'field /0/0/0/0/0/0/value', 'structure /0/0/0/0/1']])
  })
})

describe('carve-js#6952: a caption', () => {
  it('takes back the report of a form that stands', () => {
    expect(written(1, [body(row([text('a')]))], inline('emphasis', comment('%}', braced)))).toEqual([
      '| a |\n^ {/{% %} %}/}\n', ['field /caption/0/0/0/value']])
  })

  it('names what it loses below a comment in front of the rows', () => {
    expect(written(1, [comment('y'), body(row([{ type: 'soft_break' }]))], code('`', rightToLeft), text('a\0b'))).toEqual([
      '%% y\n|   |\n^ `` ` ``a\0b\n', ['structure /0', 'structure /1/0/0/0/0', 'field /caption/0/0/dir', 'field /caption/0/1/value']])
  })

  it('reports no break and no line feed that it holds', () => {
    const raw = { type: 'raw_inline', format: 'html', value: 'a\nb' }
    expect(written(1, [comment('y'), body(row([{ type: 'soft_break' }]))], text('a'), { type: 'soft_break' }, raw)).toEqual([
      '%% y\n|   |\n^ a\n  `a\n  b`{=html}\n', ['structure /0', 'structure /1/0/0/0/0']])
  })

  it('keeps the report of a form that no source holds', () => {
    expect(written(1, [body(row([text('a')]))], inline('highlight', inline('small_caps', text('b'))))).toEqual([
      '| a |\n^ {=b=}\n', ['structure /caption/0/0/0']])
  })
})

describe('carve-js#6952: a blank at an end', () => {
  it('reports nothing for the blank at the end of a cell beside a repaired row', () => {
    expect(written(2, [body(row([text('`x`')], [text('`')]), row([text('a ')], [text('b')]))])).toEqual([
      '{table header-rows=0}\n```csv\n`x`,`\na ,b\n```\n', []])
  })
  it('keeps the report of a blank before a line comment', () => {
    expect(written(1, [body(row([text('c '), comment('y')]))])).toEqual(['| c  %% y |\n', ['field /0/0/0/0/0/value']])
  })
})

describe('carve-js#6952: a shared node and an empty text', () => {
  const mention = { type: 'mention', kind: 'user', target: 'q' }

  it('keeps the report of a node that stands twice in the tree', () => {
    expect(written(1, [body(row([text('a')]))], mention, mention)).toEqual(['| a |\n^ @q@q\n', ['structure /caption/0/0']])
  })

  it('keeps the report of a node that a table shares with a paragraph', () => {
    const paragraph = inline('paragraph', text('a'), mention)
    const paths = (...children: Json[]): (string | undefined)[] =>
      writeWithDiagnostics(document(...children)).diagnostics.map(({ path }) => path)
    const captioned = { ...table(1, row([text('a')])), caption: { type: 'caption', children: [inline('paragraph', mention)] } }
    expect(paths(paragraph, captioned)).toEqual(['/children/0/children/1'])
    const cells = '/children/1/children/0/children/0/children'
    expect(paths(paragraph, table(2, row([mention], [text('x '), { type: 'soft_break' }])))).toEqual([
      `${cells}/0/children/0/children/0`, `${cells}/1/children/0/children/1`])
  })

  it('keeps the report of an empty text', () => {
    expect(written(1, [body(row([text('a')]))], inline('strong', text('x'), { type: 'hard_break' }, text('')))).toEqual([
      '| a |\n^ {*x\\\n  *}\n', ['structure /caption/0/0/2']])
  })
})

describe('carve-js#6952: beside a line feed in an attribute', () => {
  it('names a joined text at its own place', () => {
    const broken = { attrs: { keyValues: [['k', 'a\nb']] } }
    const tree = { type: 'document', astVersion: '3.0', children: [inline('paragraph', text(' '), text('b'), code('x', broken))] }
    expect(writeWithDiagnostics(tree as unknown as DocumentNode).diagnostics.map(({ path }) => path)).toEqual([
      '/children/0/children/0/value', '/children/0/children/2/attrs/keyValues/0/1'])
  })
})

describe('carve-js#6952: the spelling of a stray backtick', () => {
  it('escapes the backticks of each cell that a span joins', () => {
    const mark = { type: 'table_cell', header: false, span: 'rowspan', children: [] }
    const first = row([text('b `t`')], [], [code('a`'), text(' b `t`')]) as Json & { children: Json[] }
    const second = row([], [code(' `z')]) as Json & { children: Json[] }
    const rows = [
      { ...first, children: first.children.map((cell, at) => at === 2 ? { ...cell, rowspan: 2 } : cell) },
      { ...second, children: [...second.children, mark] }]
    const [source, losses] = written(3, [body(...rows)], { type: 'soft_break' })
    expect(source).toBe('| b \\`t\\` | | ``a` `` b \\`t\\` |\n| | `` `z`` | ^ |\n')
    expect(losses).toEqual(['field /0/1/1/0/0/value', 'structure /caption'])
  })

  it('escapes the backticks where the source then holds more of the cells', () => {
    const [source] = written(3, [body(row([link('a`b', [text('``[z](u)`c`')])], [link('a`b')], [code('v')]))])
    expect(source).toBe('| [\\`\\`\\[z\\](u)\\`c\\`](a`b) | [](a`b) | `v` |\n')
  })

  it('keeps the spelling that holds a link whose direction is lost in both', () => {
    const outer = link('a`b', [text('w `c`'), link('u')], { dir: 'rtl' })
    expect(written(2, [body(row([outer], [text('`')]), row([link('a`b')], [text('`')]))])[0]).toBe(
      '| [w \\`c\\`[](u)](a`b) | ` |\n| [](a`b) | \\` |\n')
  })
})

describe('carve-js#6952: joined cells beside a block that is written in part', () => {
  it('names the joined cell and keeps the escapes of the other blocks', () => {
    const description = (...children: Json[]): Json => inline('definition_list', inline('definition_description', ...children))
    const { source, diagnostics } = writeWithDiagnostics(document(
      description(table(1, row([text('a')]), row([text('b')]))), table(2, row([link('a`b')], [text('x`')])),
      description(inline('paragraph', text('``[z](u)`c`')))))
    expect(source).toBe(': | a |\n  | b |\n\n| [](a`b) | x\\` |\n\n: \\`\\`\\[z](u)\\`c\\`\n')
    expect(diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual(['/0', '/1/columns', '/1/0/0/1', '/2'])
  })
})
