import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (node: Inline): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [node] }],
})

it('protects a nested caret label after a blank footnote reference (carve#8405)', () => {
  for (const mark of ['*', '/']) for (const suffix of ['(u)', '{.c}']) {
    for (const prior of ['[^]', '[^ ]', '[[^]]', '[x]', '[^x]']) {
      const prefix = '^[' + prior + ' ' + mark
      const input = prefix + '[\\^]' + suffix + mark
      const caret = prior === '[x]' ? '^' : '\\^'
      expect(writeWithDiagnostics(parse(input))).toEqual({ source: prefix + '[' + caret + ']' + suffix + mark + '\n', diagnostics: [] })
    }
  }
})

it('keeps intact attribute values opaque behind an escaped closer, even across leaves', () => {
  const values = '{k="["}{k="]"}'
  for (const children of [[text(']' + values)], [text(']'), text(values)]]) {
    const doc = paragraph({ type: 'span', children })
    expect(writeWithDiagnostics(doc)).toEqual({ source: '[\\]' + values + ']{}\n', diagnostics: [] })
  }
})

it('exposes the balancing bracket when planned quote escapes invalidate an attribute', () => {
  const doc = paragraph({ type: 'link', href: 'u', children: [text('][{k="\\"]"}')] })
  const written = writeWithDiagnostics(doc)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source, { positions: false }), doc)).toBe(true)
})
