import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const caps = (value: string): Inline => ({ type: 'small_caps', children: [text(value)] })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('preserves the key of a later collapsed caret label', () => {
  for (const suffix of ['()', '(u)', '{}']) for (const gap of ['', ' x ', '\n']) {
    const source = '^[[\\^]' + suffix + gap + '[^][]'
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('repairs only the blank paired with the exposed attribute bracket', () => {
  for (const count of [1, 2, 4]) {
    const tree = paragraph({ type: 'span', children: [text('{a="\\["}' + '[^]'.repeat(count))] })
    const { source, diagnostics } = writeWithDiagnostics(tree)
    expect(diagnostics).toEqual([])
    expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
    expect(format(source)).toBe(source)
  }
})

it('keeps the text type when joining a getter-backed run', () => {
  class Word {
    get type(): 'text' { return 'text' }
    value = '^'
  }
  expect(writeWithDiagnostics(paragraph(new Word(), text('[hello')))).toEqual({ source: '^[hello\n', diagnostics: [] })
})

it('skips the attribute line before matching the first surviving pair', () => {
  const tree = paragraph(text('*'), caps('*y**'))
  const block = tree.children[0]
  if (block?.type !== 'paragraph') throw new Error('Expected paragraph')
  block.attrs = { keyValues: [['k', '*']] }
  const { source } = writeWithDiagnostics(tree)
  expect(source).toBe('{k=*}\n\\*\\*y**\n')
  expect(format(source)).toBe(source)
})

it('finds the tag after repeated code formed in separate wrappers', () => {
  const { source } = writeWithDiagnostics(paragraph(...Array.from({ length: 400 }, () => caps('`a` ')), text('<b>')))
  expect(source).toBe('\\`a\\` '.repeat(400) + '\\<b>\n')
})
