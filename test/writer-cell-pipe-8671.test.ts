// C2-B-169, C2-W-117: a pipe in a verbatim value of a cell takes a backslash and leaves the row whole.
import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TableCellNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const CELL = '/children/0/children/0/children/0/children/0/children/0/children/0'
const cell = (...children: Inline[]): TableCellNode => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })

function write(...children: Inline[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'table',
    columns: [{ type: 'table_column' }, { type: 'table_column' }],
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: [cell(...children), cell({ type: 'text', value: 'x' })] }] }] }] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

it.each<[string, string, boolean]>([
  ['a|b', 'a\\|b', true],
  ['a|b|c', 'a\\|b\\|c', true],
  ['a\\\\|b', 'a\\\\\\|b', true],
  ['`|', '`\\|', true],
  ['a\n|b', 'a \\|b', true],
  ['a\\|b', 'a\\|b', false],
  ['`a|b`', '`a|b`', false],
])('writes the comment value %j as %j', (value, written, lost) => {
  const losses = lost ? [`field-unspellable ${CELL}/value`] : []
  expect(write({ type: 'comment', form: 'braced', value })).toEqual([`| {% ${written} %} | x |\n`, losses])
  expect(write({ type: 'comment', form: 'line', value })).toEqual([`| %% ${written} | x |\n`, losses])
  expect(write({ type: 'critic_comment', value })).toEqual([`| {#${written}#} | x |\n`, losses])
})

it('writes a pipe in an autolink the same way', () => {
  expect(write({ type: 'autolink', href: 'http://a/|b' })).toEqual(['| <http://a/\\|b> | x |\n', [`field-unspellable ${CELL}/href`]])
})

it.each([
  '| {% ` %} {% a|b` %} | x |\n',
  '| <https://a.b/`> {% a|b` %} | {% c %} |\n',
  '| {% ` %} | {% a\\|b %} |\n',
])('keeps %j, where the row reads the pipe as data', (source) => {
  expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
})

it('escapes a pipe that only its own value reads as data', () => {
  const comment = (value: string): Inline => ({ type: 'comment', form: 'braced', value })
  expect(write(comment('`'), { type: 'text', value: ' ' }, comment('a`|b`')))
    .toEqual(['| {% ` %} {% a`\\|b` %} | x |\n', [`field-unspellable ${CELL.slice(0, -1)}2/value`]])
})
