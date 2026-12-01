import { expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { writeWithDiagnostics } from '../src/write.ts'
import type { DocumentNode } from '../src/ast.ts'

function strip<T>(node: T): T {
  if (node !== null && typeof node === 'object') {
    delete (node as Record<string, unknown>).pos
    delete (node as Record<string, unknown>).segments
    for (const value of Object.values(node)) strip(value)
  }
  return node
}

// carve#7250: C2-I-036 gives these atoms no attribute block, so C2-W-117 leaves the field out and reports it once.
it.each([
  ['a\\\nb', 'a\\\nb\n'],
  ['a\nb', 'a\nb\n'],
  ['a @bob b', 'a @bob b\n'],
  ['a #bob b', 'a #bob b\n'],
  ['a ... b', 'a ... b\n'],
  ['a {% x %} b', 'a {% x %} b\n'],
  ['a `<b>`{=html} b', 'a `<b>`{=html} b\n'],
])('C2-W-117: writes %j with no attribute block on its atom', (source, written) => {
  for (const [field, value] of [['attrs', { keyValues: [['aria-label', 'K']] }], ['attrs', { id: 'i', classes: ['c'] }], ['lang', 'de']] as const) {
    const document = strip(parse(source)) as DocumentNode
    const children = (document.children[0] as unknown as { children: Record<string, unknown>[] }).children
    const at = children.findIndex(child => child.type !== 'text')
    children[at]![field] = value
    const output = writeWithDiagnostics(document)
    expect(output.source).toBe(written)
    expect(output.diagnostics.map(entry => [entry.code, entry.path])).toEqual([
      ['field-unspellable', `/children/0/children/${at}/${field}`],
    ])
  }
})
