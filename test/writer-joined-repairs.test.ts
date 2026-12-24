import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const link = (): Inline => ({ type: 'link', namespace: 'link', key: '^', refForm: 'collapsed', children: [text('^')] })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

function roundTrip(tree: DocumentNode): void {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
}

it('keeps collapsed caret keys after a coalesced run of early closers', () => {
  roundTrip(paragraph(text('^['), text(']]'), link()))
  roundTrip(paragraph(text('^[]]'), link()))
})

it('preserves the pending note when a later repair discovers another closer', () => {
  roundTrip(paragraph(text('^[{a="["}'), { type: 'soft_break' }, text(']'), link(), text(']')))
})

it('pairs brackets before inline link tails with escaped attribute closers', () => {
  roundTrip(paragraph({ type: 'span', children: [text('[^][](){a="\\]"}')] }))
})

it('does not compact a nonextensible text slot in place', () => {
  const tree = paragraph(text('^'), text('[a'))
  const block = tree.children[0]
  if (block?.type !== 'paragraph') throw new Error('Expected paragraph')
  const children = Object.preventExtensions(block.children)
  roundTrip(tree)
  expect(children).toEqual([text('^'), text('[a')])
})

it('escapes both delimiters of a code shape whose fragments join through flattened wrappers', () => {
  const parts = ['`', ...Array.from({ length: 400 }, (_, i) => 'word' + i + ' '), '` ']
  const wrappers: Inline[] = parts.map(value => ({ type: 'small_caps', children: [text(value)] }))
  expect(writeWithDiagnostics(paragraph(...wrappers, text('<b>'))).source).toBe(parts.join('').replaceAll('`', '\\`') + '\\<b>\n')
})

it('respects blank references and repeated note openers beside quoted values', () => {
  for (const source of ['^\\[[^]{k="^["}[\\^]()', '^[^[{k="]"}\\][\\^][]']) roundTrip(parse(source, { positions: false }))
})

it('preserves independent attributes on either side of a repaired label', () => {
  for (const value of ['{a="\\]"}[^][', '{a=[}[a][]{a="]"}']) roundTrip(paragraph({ type: 'span', children: [text(value)] }))
})

it('copies extensible slots with a read-only length before coalescing', () => {
  const tree = paragraph(text('^'), text('[x'))
  const block = tree.children[0]
  if (block?.type !== 'paragraph') throw new Error('Expected paragraph')
  const children = Object.defineProperty(block.children, 'length', { writable: false })
  roundTrip(tree)
  expect(children).toEqual([text('^'), text('[x')])
})
