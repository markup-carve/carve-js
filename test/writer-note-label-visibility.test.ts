import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('counts brackets inside an earlier footnote reference as label content', () => {
  for (const mark of ['*', '/']) for (const key of ['[', 'a[b', '[[']) {
    const source = '^[[^' + key + ']]' + mark + '[\\^](u)' + mark
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('repairs brackets behind successive attributes after their host is escaped', () => {
  const values = '[]{a="["}{b="]"}[]()'
  const tree = paragraph({ type: 'link', href: 'u', children: [text(values)] })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
  expect(format(source)).toBe(source)
})

it('keeps the original loss path when a note run spans several plain text leaves', () => {
  const result = writeWithDiagnostics(paragraph(text('x^['), text('foo\r')))
  expect(result.diagnostics).toMatchObject([{ code: 'field-unspellable', path: '/children/0/children/1/value' }])
})

it('sees pending caret labels inside flattened small caps and extension fallbacks independently of siblings', () => {
  const label: Inline = { type: 'link', href: 'u', children: [text('^')] }
  const wrappers: Inline[] = [
    { type: 'small_caps', children: [label] },
    { type: 'inline_extension', name: 'test.label', version: '1', children: [], fallback: [label] },
  ]
  for (const wrapper of wrappers) {
    const tree = paragraph(text('^['), wrapper)
    if (wrapper.type === 'inline_extension') tree.extensions = [{ name: wrapper.name, version: '1', required: false, slots: [] }]
    const { source } = writeWithDiagnostics(tree)
    expect(source).toBe('^[[^](u)\n')
    expect(format(source)).toBe(source)
  }
})
