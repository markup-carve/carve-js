import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

function roundTrip(tree: DocumentNode): void {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
  expect(format(source)).toBe(source)
}

it('separates attribute fragments on both sides of a closing delimiter', () => {
  for (const mark of ['*', '/']) {
    const source = '[' + mark + '{k' + mark + '=\\]}]{}'
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('pairs a blank reference after exposing a bracket in an escaped attribute', () => {
  roundTrip(paragraph({ type: 'span', children: [text('{k="\\["}[^]')] }))
})

it('closes a pending note after code and before a top-level caret label', () => {
  roundTrip(paragraph(text('^[{k="^["}'), { type: 'code', value: 'c' }, text('[^]'), { type: 'link', href: 'u', children: [text('^')] }))
})

it('keeps frozen plain runs intact with and without a note opener', () => {
  for (const parts of [['a', 'b'], ['^', '[a']]) {
    const doc = paragraph(...parts.map(text))
    const block = doc.children[0]
    if (block?.type !== 'paragraph') throw new Error('Expected paragraph')
    const frozen = Object.freeze(block.children)
    expect(writeWithDiagnostics(doc)).toEqual({ source: parts.join('') + '\n', diagnostics: [] })
    expect(block.children).toBe(frozen)
    expect(block.children).toEqual(parts.map(text))
  }
})

it('locates surviving text after opaque destinations and note keys', () => {
  const opaque: Inline[] = [
    { type: 'autolink', href: 'https://x/_x_' },
    { type: 'footnote_ref', namespace: 'footnote', key: '_x_' },
  ]
  for (const node of opaque) {
    const { source } = writeWithDiagnostics(paragraph(node, { type: 'small_caps', children: [text('_x_')] }))
    expect(source.endsWith('\\_x_\n')).toBe(true)
    expect(format(source)).toBe(source)
  }
})
