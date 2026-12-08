import { describe, expect, it } from 'vitest'
import { parse, treesEqual, validateTree, writeWithDiagnostics } from '../src/index.ts'
import { DEPTH_CAP } from '../src/inline-tables.ts'

const definition = (children: unknown[]) => ({
  type: 'document',
  astVersion: '3.0',
  children: [{ type: 'snippet_definition', name: 'v', children }],
})
const text = (value: string) => [{ type: 'text', value }]

describe('C2-W-159, C2-W-088: snippet definition text takes the paragraph escapes (carve#7847)', () => {
  it.each([
    ['a [d]{e}', '{$v}: a \\[d]{e}\n'],
    ['[d]{e}', '{$v}: \\[d]{e}\n'],
    ['a [d](u)', '{$v}: a \\[d](u)\n'],
    ['a ^[d]', '{$v}: a ^\\[d]\n'],
    ['a [d][r]', '{$v}: a \\[d]\\[r]\n'],
    ['a *b* x', '{$v}: a \\*b* x\n'],
    ['a [d] x', '{$v}: a [d] x\n'],
    ['  a [d]{e}', '{$v}:   a \\[d]{e}\n'],
  ])('writes %j without loss', (value, expected) => {
    const tree = definition(text(value))
    const result = writeWithDiagnostics(tree as never)
    expect(result.source).toBe(expected)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), tree as never)).toBe(true)
  })

  it('opens no inline level of its own, as a paragraph does (C2-A-171)', () => {
    let inline: unknown = { type: 'text', value: 'a' }
    for (let i = 0; i < DEPTH_CAP; i++) inline = { type: 'emphasis', children: [inline] }
    expect(() => validateTree(definition([inline]))).not.toThrow()
  })
})
