import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const text = (value: string) => ({ type: 'text', value })
const raw = (value: string) => ({ type: 'citation_group', raw: value, children: [] })
const note = { type: 'comment', form: 'line', value: 'note' }
const structure = (path: string) => `structure-unspellable /children/0/children/${path}`
const value = (path: string) => `field-unspellable /children/0/children/${path}/value`

function written(children: readonly object[]): { source: string, losses: string[] } {
  const document: unknown = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
    extensions: usedExtensions([{ name: 'ex.e', version: '1', required: false, slots: [] }], children) }
  const { source, diagnostics } = writeWithDiagnostics(document as DocumentNode)
  return { source, losses: diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`) }
}

describe('a text with a line feed inside or behind a node written as its content (carve#8523)', () => {
  it.each([
    [[{ type: 'small_caps', children: [text('xy\nz')] }], 'xy\nz\n', [structure('0'), value('0/children/0')]],
    [[text('b'), raw('`'), text('x`\nz')], 'b`x`\nz\n', [structure('1'), value('2')]],
    [[text('a'), raw('abc %'), { type: 'ruby', pairs: [] }, raw('% ](u)'), text('xy\nz')], 'aabc %% ](u)xy\nz\n',
      [structure('1'), structure('2'), structure('3'), value('4')]],
    [[{ type: 'inline_extension', name: 'ex.e', version: '1', children: [], fallback: [text('x\ny')] }], 'x\ny\n',
      [structure('0'), value('0/fallback/0')]],
    // A text without a line feed reads back in place.
    [[{ type: 'small_caps', children: [text('a')] }, text('b\nc')], 'ab\nc\n', [structure('0'), value('1')]],
  ])('reports both in %j', (children, source, losses) => {
    expect(written(children)).toEqual({ source, losses })
  })
})

describe('texts that a line comment takes in (carve#8519)', () => {
  it.each([
    [[text('a'), note, text('x'), text('^[abc]')], 'a %% notex^[abc]\n', [value('1'), value('2'), value('3')]],
    [[text('a'), note, text('x'), text('^[b]'), { type: 'soft_break' }, text('c')], 'a %% notex\\^[b]\nc\n',
      [value('1'), value('2'), value('3')]],
  ])('reports each in %j', (children, source, losses) => {
    expect(written(children)).toEqual({ source, losses })
  })
})
