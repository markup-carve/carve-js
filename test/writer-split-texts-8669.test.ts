// C2-A-161, C2-W-091: adjacent texts are written as the one text they equal.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })

function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const cell = (...content: Inline[]): Block => ({ type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [
  { type: 'table_row', children: [{ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: content }] }] }] }] })

const HOSTS: [string, (...content: Inline[]) => Block][] = [
  ['paragraph', (...children) => ({ type: 'paragraph', children })],
  ['heading', (...children) => ({ type: 'heading', level: 1, children })],
  ['table cell', cell],
  ['strong', (...children) => ({ type: 'paragraph', children: [{ type: 'strong', children }] })],
  ['line behind a soft break', (...children) => ({ type: 'paragraph', children: [text('k'), { type: 'soft_break' }, ...children] })],
]
const PARTS = ['[a]', '(u)', 'a %', '% b', '%', '.', '..', '-', '--', '*', '*b*', '^', '[x]', '{', '=a}', '`', '\\', '!', '|', 'a ', ' b']

describe('adjacent texts (carve#8669)', () => {
  it('names the text that changed also where another block joins its texts to another spelling', () => {
    expect(write({ type: 'paragraph', children: [text('-'), text('--')] },
      { type: 'paragraph', children: [text('x'), text(' '), { type: 'comment', form: 'line', value: 'c' }] }))
      .toEqual(['-\\--\n\nx  %% c\n', ['field-unspellable /children/1/children/1/value']])
  })

  it.each([[['[a]', '(u)'], '\\[a](u)\n'], [['a %', '% b'], 'a \\%% b\n'], [['.', '..'], '\\...\n'], [['-', '', '--'], '-\\--\n']])(
    'writes %j as one text', (parts, source) => {
      expect(write({ type: 'paragraph', children: parts.map(text) })).toEqual([source, []])
    })

  it.each(HOSTS)('gives the source of the joined text in a %s', (_, host) => {
    for (const left of PARTS) for (const right of PARTS) {
      expect(write(host(text(left), text(right))), JSON.stringify([left, right])).toEqual(write(host(text(left + right))))
    }
  })

  it('names the text that a loss changed', () => {
    const children: Inline[] = [text('x'), text(' '), { type: 'comment', form: 'line', value: 'n' }]
    expect(write({ type: 'paragraph', children })).toEqual(['x  %% n\n', ['field-unspellable /children/0/children/1/value']])
  })
})
