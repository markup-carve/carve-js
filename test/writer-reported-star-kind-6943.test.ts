import { describe, expect, it } from 'vitest'
import { type ParagraphNode } from '../src/ast.ts'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { documentOf } from './support/tree.ts'

// The 0.1.14 corpus row 719 migrates to this supplied 2.0 tree. The second star
// follows a soft break but remains a potential opener of the reported star kind.
const paragraph: ParagraphNode = {
  type: 'paragraph',
  children: [{ type: 'strong', children: [{ type: 'emphasis', children: [
    { type: 'text', value: '*/' }, { type: 'soft_break' }, { type: 'text', value: '/*' },
  ] }] }],
}

describe('carve#6943: retain every reported star-kind escape', () => {
  it('writes the migrated tree with both potential star openers escaped', () => {
    const tree = documentOf(paragraph)
    const result = writeWithDiagnostics(tree)
    expect(result.source).toBe('{*{/\\*/\n/\\*/}*}\n')
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })

  it('keeps the same escape rule inside a quote', () => {
    const tree = documentOf({ type: 'block_quote', children: [paragraph] })
    const result = writeWithDiagnostics(tree)
    expect(result.source).toBe('> {*{/\\*/\n> /\\*/}*}\n')
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })
})
