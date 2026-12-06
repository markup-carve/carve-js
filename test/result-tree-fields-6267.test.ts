import { describe, expect, it } from 'vitest'
import { importDocument, migrateTree, parseWithDiagnostics, parseWithLayout } from '../public/index.ts'

describe('public tree result fields', () => {
  it('names the tree consistently without a document alias', () => {
    const results = [
      parseWithDiagnostics('a'),
      parseWithLayout('a'),
      importDocument('<p>a</p>', { from: 'html' }),
      migrateTree({ type: 'document', children: [] }),
    ]
    for (const result of results) {
      expect(result.tree.type).toBe('document')
      expect(Object.hasOwn(result, 'tree')).toBe(true)
      expect(Object.hasOwn(result, 'document')).toBe(false)
    }
  })
})
