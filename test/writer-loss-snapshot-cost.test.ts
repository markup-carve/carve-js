import { describe, expect, it } from 'vitest'
import { type Block } from '../src/ast-nodes.ts'
import { type DocumentNode } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const link = (at: number): Block => ({ type: 'paragraph', children: [
  { type: 'text', value: 'Use ' },
  { type: 'link', href: `/u/${at}`, tooltip: 't\nu', children: [{ type: 'text', value: `l${at}` }] },
  { type: 'text', value: ' and [' },
] })

const document = (count: number): DocumentNode =>
  ({ type: 'document', astVersion: '3.0', children: Array.from({ length: count }, (_, at) => link(at)) })

describe('writer pass snapshots share the losses of earlier groups', () => {
  it('keeps every group loss through the repair of each later group', () => {
    const one = writeTreeWithStats(document(1), undefined).output
    const many = writeTreeWithStats(document(60), undefined).output
    expect(one.diagnostics.map((entry) => entry.code)).toEqual(['field-unspellable'])
    expect(many.diagnostics.map((entry) => entry.code)).toEqual(Array(60).fill('field-unspellable'))
    expect(many.source.trimEnd().split('\n\n').at(-1)).toBe(one.source.trimEnd().replace('/u/0', '/u/59').replace('l0', 'l59'))
  })
})
