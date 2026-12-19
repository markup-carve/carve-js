import { expect, it } from 'vitest'
import { type Inline, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'

it('uses the following spelling once through nested interchange wrappers (carve#8356)', () => {
  for (const depth of [3, 32]) {
    let node: Inline = { type: 'small_caps', children: [text('b')] }
    for (let i = 0; i < depth; i++) node = { type: 'small_caps', children: [text('a\\'), node] }
    const result = writeWithDiagnostics(documentOf(paragraph(node)))
    expect(result.source).toBe('a\\'.repeat(depth) + 'b\n')
    expect(result.diagnostics.map(d => d.code)).toEqual(Array(depth + 1).fill('structure-unspellable'))
  }
})
