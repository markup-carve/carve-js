import { describe, expect, it } from 'vitest'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, Inline } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const ruby = (...pairs: [Inline[], Inline[]][]): Inline =>
  ({ type: 'ruby', pairs: pairs.map(([base, annotation]) => ({ type: 'ruby_pair', base, annotation })) }) as Inline
const span = (...children: Inline[]): Inline => ({ type: 'span', children }) as Inline
const link = (...children: Inline[]): Inline => ({ type: 'link', href: '/u', children }) as Inline
const smallCaps = (...children: Inline[]): Inline => ({ type: 'small_caps', children }) as Inline
const doc = (...children: Inline[]): DocumentNode =>
  ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }) as DocumentNode

function paths(tree: DocumentNode): string[] {
  return writeWithDiagnostics(tree).diagnostics.map((entry) => entry.path ?? '')
}

function types(nodes: readonly Inline[]): string[] {
  return nodes.map((node) => node.type)
}

describe('C2-A-175, C2-W-125: the link or span around a ruby reads back (carve#7176)', () => {
  it.each([
    ['a closer in one pair and an opener in the next', doc(span(ruby([[text('c')], [text('x]')]], [[text('a[b')], []]))),
      '[c(x\\])a\\[b()]{}\n'],
    ['a span nested in a base', doc(span(ruby([[span(text('x]'))], [text('y')]]))), '[[x\\]]{}(y)]{}\n'],
    ['a lone opener in a base and one behind the ruby', doc(span(ruby([[text('p[')], [text('x')]]), text('a[b'))),
      '[p\\[(x)a\\[b]{}\n'],
    ['a lone opener in a base and a pair in the annotation', doc(span(ruby([[text('a[b')], [text('a[b]c')]]))),
      '[a\\[b(a[b]c)]{}\n'],
    ['a closer in a base and an opener behind it', doc(span(ruby([[text('q]r')], [text('*a*')]]), text('p['))),
      '[q\\]r(\\*a*)p\\[]{}\n'],
    ['a link nested in a base and a closer behind it', doc(span(ruby([[link(text('[y'))], [text('x]')]]), text('a\\]'))),
      '[[\\[y](/u)(x\\])a\\\\\\]]{}\n'],
  ])('keeps the span with %s', (_name, tree, expected) => {
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe(expected)
    expect(paths(tree)).toEqual(['/children/0/children/0/children/0'])
    const read = parse(written.source).children[0] as { children: Inline[] }
    expect(types(read.children)).toEqual(['span'])
  })

  it('keeps the span where strong pair text stands before a lone opener', () => {
    const tree = doc(span(text('x]'), ruby([[text('*a*')], [text('[')]])))
    expect(writeWithDiagnostics(tree).source).toBe('[x\\]\\*a*(\\[)]{}\n')
    expect(paths(tree)).toEqual(['/children/0/children/0/children/1'])
  })

  it('keeps the span around a ruby nested in a base', () => {
    const tree = doc(span(text('x]'), ruby([[ruby([[text('q]r')], [text('[')]])], []], [[text('[y')], [text('[y')]])))
    expect(writeWithDiagnostics(tree).source).toBe('[x\\]q\\]r(\\[)()\\[y(\\[y)]{}\n')
    expect(paths(tree)).toEqual(['/children/0/children/0/children/1', '/children/0/children/0/children/1/pairs/0/base/0'])
  })

  it('keeps a link with pair text that brackets the next pair', () => {
    const tree = doc(link(ruby([[text('c')], [text('x]')]], [[text('a[b')], []])))
    expect(writeWithDiagnostics(tree).source).toBe('[c(x\\])a\\[b()](/u)\n')
    expect(paths(tree)).toEqual(['/children/0/children/0/children/0'])
  })

  it('gives the link no second link from a lone opener and closer in two pairs', () => {
    const tree = doc(link(ruby([[text('a')], [text('p[')]], [[text('x]')], []])))
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('[a(p\\[)x\\]()](/u)\n')
    expect(paths(tree)).toEqual(['/children/0/children/0/children/0'])
    expect(types((parse(written.source).children[0] as { children: Inline[] }).children)).toEqual(['link'])
  })

  it('reads the span inside the ruby back where nothing is around it', () => {
    const tree = doc(ruby([[span(text('x]'))], [text('y')]]))
    expect(writeWithDiagnostics(tree).source).toBe('[x\\]]{}(y)\n')
    expect(types((parse('[x\\]]{}(y)\n').children[0] as { children: Inline[] }).children)).toEqual(['span', 'text'])
  })

  it('keeps the span around small caps, which are written as their content', () => {
    const tree = doc(span(smallCaps(text('x]')), smallCaps(text('a[b'))))
    expect(writeWithDiagnostics(tree).source).toBe('[x\\]a\\[b]{}\n')
    expect(paths(tree)).toEqual(['/children/0/children/0/children/0', '/children/0/children/0/children/1'])
  })

  it('writes a group with a ruby as it writes the group with the ruby as its text', () => {
    const withRuby = doc(link(text('x'), ruby([[{ type: 'emphasis', children: [text('a[b')] } as Inline], [text(']')]]), text(']')),
      text('x]'))
    const asText = doc(link(text('x'), { type: 'emphasis', children: [text('a[b')] } as Inline, text('(])'), text(']')),
      text('x]'))
    const written = writeWithDiagnostics(withRuby)
    expect(written.source).toBe('[x{/a[b/}(])\\]](/u)x]\n')
    expect(written.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ['structure-unspellable', '/children/0/children/0/children/1'],
    ])
    expect(writeWithDiagnostics(asText).source).toBe('[x{/a[b/}(])\\]](/u)x]\n')
  })

  it('escapes a text node outside a ruby as before after it stood in a ruby of an earlier write', () => {
    const code = text('`c`')
    const outside = doc(link(code, text(']')))
    const alone = writeWithDiagnostics(outside).source
    writeWithDiagnostics(doc(span(ruby([[code], [text('x]')]]))))
    expect(writeWithDiagnostics(outside).source).toBe(alone)
  })

  it('escapes the text of a span nested in a base as its own content', () => {
    const tree = doc(ruby([[span(text('*a*'))], [text('x')]]))
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('[\\*a*]{}(x)\n')
    expect(paths(tree)).toEqual(['/children/0/children/0'])
    const nested = (parse(written.source).children[0] as { children: Inline[] }).children[0] as { children: Inline[] }
    expect(types(nested.children)).toEqual(['text'])
  })

  it('gives pair text the escapes of any other text (carve#8612)', () => {
    expect(writeWithDiagnostics(doc(span(ruby([[text('`c`')], [text('x]')]])))).source).toBe('[\\`c\\`(x\\])]{}\n')
  })
})
