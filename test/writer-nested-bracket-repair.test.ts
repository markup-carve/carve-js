import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

function roundtrip(tree: DocumentNode): void {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
  expect(format(source)).toBe(source)
}

it('repairs the closer left bare when a fallback escapes its partner around an attribute', () => {
  roundtrip(paragraph({ type: 'link', href: 'u', children: [text('][{k="["}]()')] }))
})

it('preserves escaped closers in a link inside a span inside a footnote', () => {
  for (const tail of ['', ' x', ' )']) {
    const source = '^[[[\\]]()]{}]' + tail
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('preserves caret links after unmatched brackets in a pending note', () => {
  roundtrip(paragraph(text('^[[[[{k="["}'), { type: 'link', href: 'u', children: [text('^')] }))
})

it('finds both opening marks when the first also occurs in the destination', () => {
  const link: Inline = { type: 'link', href: '*', children: [text('a')] }
  const caps: Inline = { type: 'small_caps', children: [text('*x**')] }
  const result = writeWithDiagnostics(paragraph(link, text('*'), caps))
  expect(result.source).toBe('[a](*)\\*\\*x**\n')
  expect(format(result.source)).toBe(result.source)
})
