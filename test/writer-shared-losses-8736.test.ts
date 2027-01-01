// C2-W-022, C2-W-088, C2-W-117, C2-W-124: supplied trees whose loss changes or hides what stands beside it (carve#8736).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const space: Inline = { type: 'non_breaking_space' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const row = (...cells: Inline[][]): Block => ({
  type: 'table', columns: cells.map(() => ({ type: 'table_column' })), children: [{ type: 'table_body', children: [{
    type: 'table_row', children: cells.map((children) => ({
      type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })) }] }],
})

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children,
    extensions: usedExtensions([{ name: 'x.y', version: '1', required: false, slots: [] }], children),
  })
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

describe('a no-break space at a line end is written as the character', () => {
  it.each<[string, Block, string, string[]]>([
    ['at the end of a cell', row([text('x'), space]), '| x\u00a0 |\n', ['structure /0/0/0/0/0/1']],
    ['before an empty text at the end of a cell', row([text('x'), space, text('')]), '| x\u00a0 |\n', ['structure /0/0/0/0/0/1']],
    ['before an empty text', paragraph(text('a'), space, text('')), 'a\u00a0\n', ['structure /0/1']],
    ['before an empty text and a soft break', paragraph(text('a'), space, text(''), soft, text('b')), 'a\u00a0\nb\n', ['structure /0/1']],
    ['before a line feed', paragraph(text('a'), space, text('\nb')), 'a\u00a0\nb\n', ['structure /0/1', 'field /0/2/value']],
    ['before a CR and a line feed', paragraph(text('a'), space, text('\r\nb')), 'a\u00a0\r\nb\n', ['structure /0/1', 'field /0/2/value']],
  ])('%s', (_, block, source, losses) => {
    expect(write(block)).toEqual([source, losses])
  })

  it('stays an escape inside a cell', () => {
    expect(write(row([text('x'), space, text('y')]))).toEqual(['| x\\ y |\n', []])
  })
})

describe('a span beside a lost break or blank takes the escapes it takes alone', () => {
  const SOURCE = '[\\^\\{t\\=\\"\\^\\[\\"\\}\\^\\[a\\]]{.c}'
  const span = (): Inline => ({ type: 'span', attrs: { classes: ['c'] }, children: [text('^{t="^["}^[a]')] })
  it.each<[string, Block, string, string[]]>([
    ['a tab at the start of a heading', { type: 'heading', level: 1, children: [text('\t'), text('x'), span()] },
      `= \tx${SOURCE}\n`, ['field /0/0/value']],
    ['a soft break at the end', paragraph(text('x'), span(), soft), `x${SOURCE}\n`, ['structure /0/2']],
    ['a blank line', paragraph(span(), soft, soft, text('z')), `${SOURCE}\n\nz\n`, ['structure /0/2']],
    ['a line feed', paragraph(span(), text('\nb')), `${SOURCE}\nb\n`, ['field /0/1/value']],
    ['an empty text at the end', paragraph(text('x'), span(), text('')), `x${SOURCE}\n`, ['structure /0/2']],
    ['an empty text between two spans', paragraph(span(), text(''), span()), `${SOURCE}${SOURCE}\n`, ['structure /0/1']],
  ])('%s', (_, block, source, losses) => {
    expect(write(block)).toEqual([source, losses])
  })
})

describe('an id, a class or a language without a spelling costs only its field', () => {
  const div = (fields: object): Block => ({ type: 'div', children: [paragraph(text('x'))], ...fields })
  it.each<[string, Block, string, string[]]>([
    ['a line feed in the id', div({ attrs: { id: 'i\nj' } }), '{id="i j"}\n:::\nx\n:::\n', ['field /0/attrs']],
    ['a line feed in a class', div({ attrs: { classes: ['a\nb'] } }), '{class="a b"}\n:::\nx\n:::\n', ['field /0/attrs']],
    ['a language with a brace', div({ lang: 'x}' }), ':::\nx\n:::\n', ['field /0/lang']],
    ['a language with a space beside an id', div({ lang: 'a b', attrs: { id: 'i' } }), '{#i}\n:::\nx\n:::\n', ['field /0/lang']],
    ['a line feed in the id of a table', { ...row([text('x')]), attrs: { id: 'i\nj' } } as Block, '{id="i j"}\n| x |\n', ['field /0/attrs']],
    ['a line feed in the class of a span', paragraph({ type: 'span', attrs: { classes: ['a\nb'] }, children: [text('x')] }),
      '[x]{class="a b"}\n', ['field /0/0/attrs']],
  ])('%s', (_, block, source, losses) => {
    expect(write(block)).toEqual([source, losses])
  })
})
