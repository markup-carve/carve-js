import { expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

it('retains independent lint escapes after a structure loss (carve#8381)', () => {
  const name = 'org.x.box'
  const text = { type: 'text', value: '_x_ <b>' } as const
  const wrapper = { name, version: '1', children: [] }
  const block: Node = { ...wrapper, type: 'block_extension', fallback: [{ type: 'paragraph', children: [text] }] }
  const inline: Node = { ...wrapper, type: 'inline_extension', fallback: [text] }
  const doc: DocumentNode = {
    type: 'document', astVersion: '3.0', children: [block],
    extensions: [{ name, version: '1', required: false, slots: [] }],
  }
  expect(writeWithDiagnostics({ ...doc, children: [{
    ...block, children: [{ type: 'paragraph', children: [{ ...text, value: '<i>' }] }],
  }] }).source).toBe('\\_x_ \\<b>\n')
  const paragraph: Node = { type: 'paragraph', children: [inline] }
  for (const child of [block, paragraph]) {
    expect(writeWithDiagnostics({ ...doc, children: [child] })).toMatchObject({
      source: '\\_x_ \\<b>\n', diagnostics: [{ code: 'structure-unspellable' }],
    })
  }
  expect(writeWithDiagnostics({ ...doc, children: [{
    ...block, fallback: [{ type: 'paragraph', children: [{ ...text, value: '_x_' }] }],
  }] }).source).toBe('\\_x_\n')
  expect(writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [
      { ...text, value: text.value + ' ' }, { type: 'code', value: 'a' }, { type: 'code', value: 'b' },
    ] }],
  })).toMatchObject({
    source: '\\_x_ \\<b> `ab`\n', diagnostics: [{ code: 'structure-unspellable', path: '/children/0/children/2' }],
  })
})
