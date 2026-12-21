import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

function paragraph(children: Inline[]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
}

it('keeps literal brackets from flattened children inside their span (#6692)', () => {
  for (const [value, written] of [['z]', 'z\\]'], ['[z]', '\\[z]']] as const) {
    const doc = paragraph([{ type: 'strong', children: [{ type: 'text', value: 'c' }, { type: 'span', children: [
      { type: 'text', value: 'd\\' }, { type: 'small_caps', children: [{ type: 'text', value }] },
    ] }] }])
    const result = writeWithDiagnostics(doc)
    expect(result.source).toBe('*c[d\\' + written + ']{}*\n')
    expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0/children/1/children/1'])
  }
})

it('reports only the flattened wrapper when nested pairs survive (carve#8417)', () => {
  for (const type of ['highlight', 'strike'] as const) {
    const doc = paragraph([{ type: 'small_caps', children: [{ type: 'text', value: 'a' }, {
      type: 'underline', children: [{ type: 'text', value: 'a' }, {
        type, children: [{ type: 'text', value: '/' }, {
          type: 'underline', children: [{ type: 'text', value: '/' }, { type: 'code', value: 'x' }],
        }],
      }],
    }] }])
    const result = writeWithDiagnostics(doc)
    const mark = type === 'highlight' ? '=' : '~'
    expect(result.source).toBe('a{_a{' + mark + '\\/{_/`x`_}' + mark + '}_}\n')
    expect(result.diagnostics.map(d => [d.code, d.path])).toEqual([['structure-unspellable', '/children/0/children/0']])
  }
})
