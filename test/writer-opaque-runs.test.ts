import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const caps = (...parts: string[]): Inline => ({ type: 'small_caps', children: parts.map(text) })

it('preserves a reference closed by the first bracketed child before a caret label', () => {
  for (const mark of ['*', '/']) {
    const source = '^[[^a[b]{}]' + mark + '[\\^]()' + mark
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('preserves a blank reference closing a note before a top-level caret label', () => {
  for (const token of ['\n', '`c`']) {
    const source = '^[{k="^["}[^]' + token + '[\\^]()'
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('matches a title before its body even when the body loses a wrapper', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'admonition', kind: 'note', title: [text('_x_')], children: [{ type: 'paragraph', children: [caps('abc')] }] },
  ] }
  const { source } = writeWithDiagnostics(tree)
  expect(source).toBe('::: note "\\_x_"\nabc\n:::\n')
  expect(format(source)).toBe(source)
})

it('keeps contiguous supplied text positions through a code shape across leaves', () => {
  for (const parts of [['`', '_x_', '` ', '_x_'], ['`_x_` ', '_x_']]) {
    const { source } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [caps(...parts)] },
    ] })
    expect(source).toBe('\\`\\_x_\\` \\_x_\n')
    expect(format(source)).toBe(source)
  }
})
