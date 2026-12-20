import { expect, it } from 'vitest'
import type { DivNode, DocumentNode, SpanNode } from '../src/ast.ts'
import { renderWithDiagnostics } from '../src/index.ts'

const name = 'test.wrapper'
const doc: DocumentNode = {
  type: 'document', astVersion: '3.0', extensions: [{ name, version: '1', required: false, slots: [] }],
  children: [{ type: 'paragraph', children: [{ type: 'inline_extension', name, version: '1',
    children: [], fallback: [{ type: 'text', value: 'fallback' }] }] }],
}

it.each(['span', 'div'] as const)('recovers when a renderer supplies malformed %s children (C2-X-050)', (type) => {
  const node: SpanNode | DivNode = { type, children: [] }
  // An untyped host can supply a non-list. Bound reads so a stalled cursor fails the test promptly.
  let reads = 0
  Reflect.set(node, 'children', { get length() {
    if (++reads > 10) throw new Error('stalled cursor')
    return undefined
  } })
  const result = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1', render: (_, host) =>
    node.type === 'span' ? host.inlines([node]) : host.blocks([node]) } } })
  expect(reads).toBeLessThanOrEqual(10)
  expect(result.html).toBe('<p>fallback</p>')
  expect(result.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
})
