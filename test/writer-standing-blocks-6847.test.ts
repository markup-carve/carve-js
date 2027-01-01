// C2-W-124: a loss is reported at the node that did not read back, and not at a block that the source holds.
import { expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const comment = (value: string): Block => ({ type: 'comment', form: 'line', value }) as Block

function reports(...children: Block[]): string[] {
  const { diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', extensions: [], children } as DocumentNode)
  return diagnostics.map(({ code, path }) => `${code.slice(0, code.indexOf('-'))} ${path}`)
}

it('does not name a paragraph behind a list that is lost', () => {
  const row = { type: 'table_row', children: [{ type: 'table_cell', header: false,
    children: [{ type: 'cell_paragraph', children: [text('a')] }] }] }
  const table = { type: 'table', columns: [{ type: 'table_column' }], children: [comment(' c'), { type: 'table_body', children: [row] }] }
  const list = { type: 'definition_list', children: [{ type: 'definition_description', children: [table] }] } as Block
  expect(reports(list, paragraph(text('w')))).toEqual(['structure /children/0'])
})

it('does not name a paragraph behind one that a blank line splits', () => {
  const strong: Inline = { type: 'strong', children: [text('a\n\nb')] }
  expect(reports({ type: 'block_quote', children: [paragraph(strong), paragraph(text('c'))] } as Block))
    .toEqual(['structure /children/0/children/0/children/0', 'field /children/0/children/0/children/0/children/0/value'])
})

it('names the lost break of a term that stands, and not the term', () => {
  const list = { type: 'definition_list', children: [{ type: 'definition_term', children: [] },
    { type: 'definition_description', children: [paragraph(text('a'))] }, { type: 'definition_term', children: [soft, text('a')] }] }
  expect(reports(list as Block)).toEqual(['structure /children/0/children/0', 'structure /children/0/children/2/children/0'])
})

it('names the lost comment of a table body that stands, and not the body', () => {
  const table = { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [comment(' c')] }] }
  expect(reports(table as unknown as Block)).toEqual(['field /children/0/columns', 'structure /children/0/children/0/children/0'])
})

it('keeps the report of a break in front of a paragraph that stands', () => {
  expect(reports(paragraph(text('a'), soft, soft, text('b')), paragraph(text('b')))).toEqual(['structure /children/0/children/2'])
})

it('keeps the report of a block whose title is lost in a way that no other report names', () => {
  const image: Inline = { type: 'image', src: 'a\n\nb', alt: '[x' }
  expect(reports({ type: 'div', title: [text('<===>')], children: [paragraph(image)] } as Block))
    .toEqual(['structure /children/0', 'structure /children/0/children/0/children/0'])
})

it('keeps the report of a list behind one that loses a term without a report', () => {
  const list = (...terms: Inline[][]): Block =>
    ({ type: 'definition_list', children: terms.map((children) => ({ type: 'definition_term', children })) }) as Block
  const first = { ...list([text('a\n\nb')], [text('-')]) } as Extract<Block, { type: 'definition_list' }>
  first.children.splice(1, 0, { type: 'definition_description', children: [] })
  const item = { type: 'list_item', children: [first, list([{ type: 'image', src: 'u', alt: '[x' }])] }
  const outer = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [item] } as Block
  expect(reports(outer)).toContain('structure /children/0/children/0/children/1')
})

it('compares more blocks than a call takes arguments', () => {
  const split = (): Block => paragraph(text('x\0y'))
  const between = Array.from({ length: 130_000 }, () => paragraph(text('x')))
  const { diagnostics } = writeWithDiagnostics(
    { type: 'document', astVersion: '3.0', extensions: [], children: [split(), ...between, split()] } as DocumentNode)
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value', '/children/130001/children/0/value'])
})
