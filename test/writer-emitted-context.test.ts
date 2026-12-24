import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('accounts for the parentheses separating the base and annotation of a lost ruby', () => {
  const ruby: Inline = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text('{')], annotation: [text('a=]}')] }] }
  const result = writeWithDiagnostics(paragraph({ type: 'link', href: 'u', children: [ruby] }))
  expect(result.source).toBe('[{(a=\\]})](u)\n')
  expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/0'])
})

it('keeps escaped punctuation distinct from attribute whitespace', () => {
  const tree = paragraph({ type: 'span', children: [text('{{a=]}]()')] })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
})

it('leaves quoted attribute brackets intact during bulk escapes', () => {
  const value = '[x][{a="["}]{}'
  const tree = paragraph({ type: 'link', href: 'u', children: [text(value)] })
  for (let split = 0; split < value.length; split++) {
    const children = [text(value.slice(0, split)), text(value.slice(split))].filter(child => child.value)
    const { source, diagnostics } = writeWithDiagnostics(paragraph({ type: 'link', href: 'u', children }))
    expect(diagnostics).toEqual([])
    expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
  }
})

it('keeps the first mark of a split autolink separate from a later tag', () => {
  const result = writeWithDiagnostics(paragraph({ type: 'small_caps', children: [text('<'), text('x:y> <b>')] }))
  expect(result.source).toBe('\\<x:y> \\<b>\n')
  expect(format(result.source)).toBe(result.source)
})

it('advances across repeated flattened markup before a surviving tag', () => {
  const children = Array.from({ length: 400 }, () => text('*a* '))
  const result = writeWithDiagnostics(paragraph({ type: 'small_caps', children: [...children, text('<b>')] }))
  expect(result.source).toBe('\\*a* '.repeat(children.length) + '\\<b>\n')
})

it('locates marks using quoted title rules after a backslash before whitespace', () => {
  const result = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children: [
      { type: 'code_block', syntax: 'r', title: [{ type: 'code', value: 'a \\ _x_' }], value: 'x\n' },
    ],
  })
  expect(result.source).toBe('```r "a \\ \\_x_"\nx\n```\n')
})
