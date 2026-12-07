import { describe, expect, it } from 'vitest'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, Inline } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const ruby = (...pairs: [Inline[], Inline[]][]): Inline =>
  ({ type: 'ruby', pairs: pairs.map(([base, annotation]) => ({ type: 'ruby_pair', base, annotation })) }) as Inline
const link = (...children: Inline[]): Inline => ({ type: 'link', href: '/u', children }) as Inline
const doc = (...children: Inline[]): DocumentNode =>
  ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }) as DocumentNode

function paths(tree: DocumentNode): string[] {
  return writeWithDiagnostics(tree).diagnostics.map((entry) => `${entry.code} ${entry.path}`)
}

/** The owner of the ruby reads back with its type, so only the ruby is lost. */
function ownerReadsBack(tree: DocumentNode): void {
  const read = parse(writeWithDiagnostics(tree).source).children[0]
  const owner = (tree.children[0] as { children: Inline[] }).children[0]!
  expect(read?.type).toBe('paragraph')
  expect((read as { children: Inline[] }).children.map((node) => node.type)).toEqual([owner.type])
}

describe('C2-A-175, C2-W-125: ruby pair text keeps the bracket escapes of the bracket it stands in (carve#7170)', () => {
  it('writes the ticket tree with the closer escaped and reports only the ruby', () => {
    const tree = doc(link(ruby([[text('a]b')], [text('x')]])))
    expect(writeWithDiagnostics(tree).source).toBe('[a\\]b(x)](/u)\n')
    expect(paths(tree)).toEqual(['structure-unspellable /children/0/children/0/children/0'])
    ownerReadsBack(tree)
  })

  it.each([
    ['a closer in the annotation', doc(link(ruby([[text('a')], [text('x]y')]]))), '[a(x\\]y)](/u)\n'],
    ['an opener in the base', doc(link(ruby([[text('a[b')], [text('x')]]))), '[a\\[b(x)](/u)\n'],
    ['an opener in the annotation', doc(link(ruby([[text('a')], [text('x[')]]))), '[a(x\\[)](/u)\n'],
    ['a pair across base and annotation', doc(link(ruby([[text('a[b')], [text('x]')]]))), '[a[b(x])](/u)\n'],
    ['a pair across two pairs', doc(link(ruby([[text('a[')], [text('x')]], [[text('b')], [text(']y')]]))),
      '[a[(x)b(]y)](/u)\n'],
    ['a pair with link text before', doc(link(text('p['), ruby([[text('a]b')], [text('x')]]))), '[p[a]b(x)](/u)\n'],
    ['a ruby inside emphasis', doc(link({ type: 'emphasis', children: [ruby([[text('a]b')], [text('x')]])] } as Inline)),
      '[/a\\]b(x)/](/u)\n'],
    ['strong inside the base', doc(link(ruby([[{ type: 'strong', children: [text('a]b')] } as Inline], [text('x')]]))),
      '[*a\\]b*(x)](/u)\n'],
    ['a span', doc({ type: 'span', children: [ruby([[text('a]b')], [text('x')]])] } as Inline), '[a\\]b(x)]{}\n'],
    ['an opener in a span', doc({ type: 'span', children: [ruby([[text('a[b')], [text('x')]])] } as Inline),
      '[a\\[b(x)]{}\n'],
  ])('keeps the owner with %s', (_name, tree, expected) => {
    expect(writeWithDiagnostics(tree).source).toBe(expected)
    expect(paths(tree)).toHaveLength(1)
    ownerReadsBack(tree)
  })

  it('leaves pair text outside a bracket as it was', () => {
    const tree = doc(ruby([[text('a]b')], [text('x')]]))
    expect(writeWithDiagnostics(tree).source).toBe('a]b(x)\n')
    expect(treesEqual(parse('a]b(x)\n'), parse(writeWithDiagnostics(tree).source))).toBe(true)
  })
})
