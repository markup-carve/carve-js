import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('preserves a reference label in a note opened before a break or code span', () => {
  for (const token of ['\n', '`c`']) for (const mark of ['*', '/']) {
    const source = '^[' + token + '[^[x]]' + mark + '[\\^]()' + mark
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('remembers a blank reference closing a note inside a preceding pair', () => {
  for (const mark of ['*', '/']) {
    const source = '^[{k="^["}' + mark + '[^]' + mark + '[\\^]()'
    expect(writeWithDiagnostics(parse(source))).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('rechecks bracket visibility after escaping the partner of a fallback opener', () => {
  const cases: Inline[] = [
    { type: 'link', href: 'u', children: [text('[^][][]{a="]"}')] },
    { type: 'span', children: [text('[[^]]{a="\\]"}')] },
  ]
  for (const child of cases) {
    const tree = paragraph(child)
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source, { positions: false }), tree)).toBe(true)
    expect(format(result.source)).toBe(result.source)
  }
})

it('skips the paired delimiter before the first surviving text mark', () => {
  const result = writeWithDiagnostics(paragraph({ type: 'strong', children: [text('a')] }, text('*'),
    { type: 'small_caps', children: [text('*y**')] }))
  expect(result.source).toBe('{*a*}\\*\\*y**\n')
  expect(format(result.source)).toBe(result.source)
})
