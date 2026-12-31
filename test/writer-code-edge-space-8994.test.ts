import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

const codeTree = (value: string): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [{ type: 'code', value }] }],
})

const written = (tree: DocumentNode): { source: string, losses: unknown[], value: unknown } => {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  const paragraph = parse(source).children[0]
  const code = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined
  return { source, losses: diagnostics.map(({ code: name, path }) => [name, path]),
    value: code?.type === 'code' ? code.value : null }
}

// C2-W-016, C2-W-117: the span stays where the space that replaces a line feed is the one C2-I-016 removes again.
describe('a code line that opens a block beside the edge of its span', () => {
  it('keeps the code span of an HTML import', () => {
    const result = importDocument('<p><code>\r```\r</code>\r</p>', { from: 'html' })
    expect(result.source).toBe('` ```\n`\n')
    expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['import-whitespace-normalized', undefined],
      ['field-unspellable', '/children/0/children/0/value'],
    ])
  })

  it.each([
    ['a fence behind the opening run', '\n```\n', '` ```\n`\n', '```\n'],
    ['a longer fence', '\n````\n', '` ````\n`\n', '````\n'],
  ])('keeps the span for %s', (_name, value, source, kept) => {
    expect(written(codeTree(value))).toEqual({
      source, losses: [['field-unspellable', '/children/0/children/0/value']], value: kept,
    })
  })

  it('keeps the values that a space away from the edge already spelled', () => {
    expect(written(codeTree('a\n```\nb')).source).toBe('`a ```\nb`\n')
    expect(written(codeTree('\n````\nb')).source).toBe('`\n```` b`\n')
    expect(written(codeTree('\n:::\n')).source).toBe('` :::\n`\n')
  })
})
