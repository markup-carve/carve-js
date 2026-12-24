import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const caps = (value: string): Inline => ({ type: 'small_caps', children: [{ type: 'text', value }] })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('preserves a nested caret link after a blank reference in the same pair', () => {
  for (const mark of ['*', '/']) {
    const source = '^[' + mark + '[^] [\\^]()' + mark
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('leaves quoted closers intact during the fallback bracket repair', () => {
  const tree = paragraph({ type: 'span', children: [{ type: 'text', value: '[]{k="\\]"}]' }] })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
  expect(format(source)).toBe(source)
})

it('keeps positioned pairs separate from reference labels and comments', () => {
  const link: Inline = { type: 'link', key: 'a_', namespace: 'link', refForm: 'collapsed', children: [{ type: 'text', value: 'a_' }] }
  const comment: Inline = { type: 'comment', form: 'braced', value: '<b>' }
  expect(writeWithDiagnostics(paragraph(link, caps(' _*x*_'))).source).toBe('[a_][] \\_\\*x*_\n')
  expect(writeWithDiagnostics(paragraph(comment, caps('<b>'))).source).toBe('{% <b> %}\\<b>\n')
})

it('counts automatic cell escapes before settled pair marks', () => {
  const tree = parse('| a |', { positions: false })
  const table = tree.children[0]
  const section = table?.type === 'table' ? table.children[0] : undefined
  const row = section?.type !== 'comment' ? section?.children[0] : undefined
  const cell = row?.type !== 'comment' ? row?.children[0] : undefined
  const line = cell?.children[0]
  if (line?.type !== 'cell_paragraph') throw new Error('Expected a cell paragraph')
  line.children = [caps('a | _x_')]
  expect(writeWithDiagnostics(tree).source).toBe('| a \\| \\_x_ |\n')
})

it('batches settled pairs that use a shared closer beyond the round limit', () => {
  for (const mark of ['_', '=', '~~']) {
    const value = (mark + 'a ').repeat(66) + 'z' + mark
    const { source } = writeWithDiagnostics(paragraph(caps(value)))
    expect(source).toBe(format(value))
    expect(format(source)).toBe(source)
  }
})
