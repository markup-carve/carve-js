// carve-js#6835: a snippet value written on one line reports each node of its copy once, at the node it copies.
import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const doc = (children: unknown[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children } as DocumentNode)
const text = (value: string): unknown => ({ type: 'text', value })
const written = (document: DocumentNode): [string, string[]] => {
  const output = writeWithDiagnostics(document)
  return [output.source, output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

describe('carve-js#6835: the copy of a snippet value', () => {
  it('C2-W-002: writes a brace of a split text as for the joined text', () => {
    const tree = doc([{ type: 'paragraph', children: [{ type: 'underline', children: [text('b{a'), text('b')] }] }])
    expect(written(tree)).toEqual(['{_b\\{ab_}\n', []])
  })

  it('C2-W-159: reports the small caps once, at the node the copy stands for', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('a'), { type: 'hard_break' },
      { type: 'small_caps', children: [text('b')] }] }])
    expect(written(tree)).toEqual(['{$v}: a b\n', ['structure-unspellable /children/0',
      'structure-unspellable /children/0/children/1', 'structure-unspellable /children/0/children/2']])
  })

  it('C2-W-151: drops the space of a break at the end of small caps, with no report at the document', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [{ type: 'small_caps',
      children: [text('a'), { type: 'hard_break' }] }] }])
    expect(written(tree)).toEqual(['{$v}: a\n', ['structure-unspellable /children/0', 'structure-unspellable /children/0/children/0']])
  })

  it('C2-W-159: writes the value again after the tree changed', () => {
    const first = text('a') as { value: string }
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [first, { type: 'soft_break' }, text('b')] }])
    expect(written(tree)[0]).toBe('{$v}: a b\n')
    first.value = 'changed'
    expect(written(tree)[0]).toBe('{$v}: changed b\n')
  })

  it('C2-W-159: keeps the space of a break before the hard break at the end', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('a'), { type: 'soft_break' }, { type: 'hard_break' }] }])
    expect(written(tree)[0]).toBe('{$v}: a \\\n')
  })

  it('C2-W-151: drops the spaces before small caps that are left empty', () => {
    const tree = doc([{ type: 'snippet_definition', name: 'v', children: [text('x'), { type: 'soft_break' },
      { type: 'small_caps', children: [{ type: 'hard_break' }] }, { type: 'soft_break' }] }])
    expect(written(tree)[0]).toBe('{$v}: x\n')
  })
})
