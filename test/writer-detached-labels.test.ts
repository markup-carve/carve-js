import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('preserves caret keys containing nested brackets after an unfinished note', () => {
  for (const label of ['^[a]', '^[a]()', '^[^][]']) {
    const source = '^[[\\^]() [' + label + '][]'
    const tree = parse(source, { positions: false })
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source, { positions: false }), tree)).toBe(true)
  }
})

it('repairs exposed brackets when an attribute loses its host', () => {
  for (const value of ['[]{a="\\["}[^]', '[x]{a="\\["}[^ ]', '[^]{a="\\]"}]']) {
    const children = [text(value)]
    const labels: Inline[] = [{ type: 'span', children }]
    if (!value.endsWith('}]')) labels.push({ type: 'link', href: 'u', children })
    for (const label of labels) {
      const tree = paragraph(label)
      const { source, diagnostics } = writeWithDiagnostics(tree)
      expect(diagnostics).toEqual([])
      expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
      expect(format(source)).toBe(source)
    }
  }
})

it('leaves sealed child arrays intact when coalescing a split note', () => {
  const tree = paragraph(text('^'), text('[x'))
  const block = tree.children[0]
  if (block?.type !== 'paragraph') throw new Error('Expected paragraph')
  const children = Object.seal(block.children)
  expect(writeWithDiagnostics(tree)).toEqual({ source: '^[x\n', diagnostics: [] })
  expect(children).toEqual([text('^'), text('[x')])
})

it('escapes distinct code shapes in flattened text at their own delimiters', () => {
  const parts = Array.from({ length: 400 }, (_, i) => '`code' + i + '` ')
  const wrappers: Inline[] = parts.map(value => ({ type: 'small_caps', children: [text(value)] }))
  expect(writeWithDiagnostics(paragraph(...wrappers, text('<b>'))).source).toBe(parts.join('').replaceAll('`', '\\`') + '\\<b>\n')
})
