import { describe, expect, it } from 'vitest'
import { type DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/write.ts'

function document(child: object): DocumentNode {
  return { astVersion: '3.0', type: 'document', children: [
    { type: 'snippet_definition', name: 'x', children: [child] },
    { type: 'snippet_use', name: 'x', mode: 'block' },
  ] } as unknown as DocumentNode
}

describe('C2-W-117: a snippet body loses an inline text field, not its definition', () => {
  for (const [field, value] of [
    ['lang', 'de'], ['dir', 'rtl'], ['attrs', { classes: ['c'] }],
  ] as const) {
    it(`reports ${field} at the text field`, () => {
      const written = writeWithDiagnostics(document({ type: 'text', value: 'Hello', [field]: value }))
      expect(written.source).toBe('{$x}: Hello\n\n{{ $x }}\n')
      expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
        ['field-unspellable', `/children/0/children/0/${field}`],
      ])
    })
  }

  it('attributes the loss through a nested inline container', () => {
    const written = writeWithDiagnostics(document({ type: 'emphasis', children: [
      { type: 'text', value: 'Hello', lang: 'de' },
    ] }))
    expect(written.source).toBe('{$x}: /Hello/\n\n{{ $x }}\n')
    expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/0/lang'],
    ])
  })
})
