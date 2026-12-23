import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string) => ({ type: 'text', value })
const raw = (value: string) => ({ type: 'citation_group', raw: value, children: [] })
const ruby = (base: string, annotation: string) =>
  ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text(base)], annotation: [text(annotation)] }] })
const fallback = (value: string) => ({ type: 'inline_extension', name: 'ex.e', version: '1', children: [], fallback: [text(value)] })
const strike = (value: string) => ({ type: 'strike', children: [text(value)] })
const empty = { type: 'emphasis', children: [] }

function strong(children: readonly object[]): DocumentNode {
  const document: unknown = {
    type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [{ type: 'strong', children }] }],
    extensions: [{ name: 'ex.e', version: '1', required: false, slots: [] }],
  }
  return document as DocumentNode
}

describe('a pair around content that takes no escape (carve#8524)', () => {
  it.each([
    [[raw('x*'), strike('} z')], '{*x*{~} z~}*}'],
    [[ruby('x', 'y*'), text('} z')], '{*x(y*)} z*}'],
    [[raw('x* y \\'), raw('*'), empty, raw('} z')], '{*x* y \\*} z*}'],
    [[raw('x* y `a*'), empty, raw('}b` z')], '{*x* y `a*}b` z*}'],
    [[fallback('x*(y)')], '{*x*(y)*}'],
    // The bare pair closes at its own mark, or the braced one closes early too.
    [[ruby('x/', 'y')], '*x/(y)*'],
    [[raw('x*'), raw('} z')], '*x*} z*'],
    [[raw('x\\* y**} z')], '*x\\* y**} z*'],
  ])('writes %j as %s', (children, expected) => {
    const { source } = writeWithDiagnostics(strong(children))
    expect(source).toBe(`${expected}\n`)
    expect(format(source)).toBe(source)
  })
})
