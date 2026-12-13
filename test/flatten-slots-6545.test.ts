import { describe, expect, it, vi } from 'vitest'
import type { BlockExtensionNode, DocumentNode, IncludeNode, ParagraphNode } from '../src/ast.ts'

const capture = vi.hoisted(() => ({ tree: null as DocumentNode | null }))
vi.mock('../src/write.ts', () => ({ write: (tree: DocumentNode) => { capture.tree = tree; return 'flattened\n' } }))
vi.mock('../src/api.ts', () => ({ render: () => '<p>same</p>' }))

import { flatten } from '../src/flatten.ts'

const included = (value: string): IncludeNode => ({ type: 'include', path: `${value}.crv`, children: [
  { type: 'paragraph', children: [{ type: 'text', value }] },
] })

function paragraph(value: string): ParagraphNode {
  return { type: 'paragraph', children: [{ type: 'text', value }] }
}

describe('flatten declared slots', () => {
  it('splices extension and metadata slots but leaves typed records in data alone', () => {
    const opaque = { type: 'include', path: 'opaque.crv', children: [paragraph('opaque')] }
    const extension: BlockExtensionNode = { type: 'block_extension', name: 'test.box', version: '1', children: [],
      slots: { body: [included('slot')] }, fallback: [paragraph('fallback')], data: { records: [opaque] } }
    const untouched = paragraph('unchanged')
    const document: DocumentNode = { type: 'document', astVersion: '3.0',
      extensions: [{ name: 'test.box', version: '1', required: false, slots: ['body'] }], children: [extension, untouched],
      metadata: { fields: { note: { kind: 'blocks', value: [included('metadata')] } } } }
    expect(flatten(document)).toEqual({ source: 'flattened\n', same: true })
    const changed = capture.tree?.children[0]
    expect(changed?.type).toBe('block_extension')
    if (changed?.type !== 'block_extension') return
    expect(changed.slots?.body?.[0]?.type).toBe('paragraph')
    expect(capture.tree?.metadata?.fields?.['note']).toMatchObject({ kind: 'blocks', value: [{ type: 'paragraph' }] })
    expect(changed.data?.['records']).toEqual([opaque])
    expect(changed.data?.['records']).toBe(extension.data?.['records'])
    expect(capture.tree?.children[1]).toBe(untouched)
  })
})
