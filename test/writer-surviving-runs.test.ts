import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const caps = (value: string): Inline => ({ type: 'small_caps', children: [text(value)] })
const doc = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('escapes the pairs that flattened text spells (carve#8381, carve#8612)', () => {
  for (const [value, expected] of [
    ['_*x*_', '\\_\\*x*_'],
    ['_a_ `_y_` <b>', '\\_a_ \\`\\_y_\\` \\<b>'],
    ['`_y_` _a_ <b>', '\\`\\_y_\\` \\_a_ \\<b>'],
    ['_*x*_ _a_ <b>', '\\_\\*x*_ \\_a_ \\<b>'],
  ] as const) {
    const result = writeWithDiagnostics(doc(caps(value)))
    expect(result.source).toBe(expected + '\n')
    expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0'])
    expect(format(result.source)).toBe(result.source)
  }
})

it('keeps an adjacent bracket and brace opaque inside an unquoted attribute', () => {
  const result = writeWithDiagnostics(doc({ type: 'span', children: [caps('{k=]{x]}')] }))
  expect(result.source).toBe('[{k=]{x]}]{}\n')
  expect(format(result.source)).toBe(result.source)
})

it('reads nested note openers the same way across every text boundary (carve#8405)', () => {
  const label: Inline = { type: 'link', href: 'u', children: [text('^')] }
  const value = '^[ [^[[]] '
  const expected = writeWithDiagnostics(doc(text(value), label))
  expect(expected.diagnostics).toEqual([])
  for (let at = 1; at < value.length; at++) {
    expect(writeWithDiagnostics(doc(text(value.slice(0, at)), text(value.slice(at)), label))).toEqual(expected)
  }
})
