import { describe, expect, it } from 'vitest'
import type { Inline, LinkNode, RubyNode, SmallCapsNode, TextNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const caps = (...children: Inline[]): SmallCapsNode => ({ type: 'small_caps', children })
const ruby = (...base: Inline[]): RubyNode => ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base, annotation: [text('y')] }] })
const link = (...children: Inline[]): LinkNode => ({ type: 'link', href: '/u', children })

function written(...children: Inline[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(
    { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] })
  return [source, diagnostics.map(({ code, path }) => `${code} ${(path ?? '').replace('/children/0/children/0', '')}`)]
}

describe('C2-W-125 case five, C2-A-175: a caret that a ruby or small caps puts at the start of a link (carve#8755)', () => {
  it.each<[Inline[], string]>([
    [[ruby(text('^[n'))], '\\^\\[n(y)'],
    [[ruby(text('^a'))], '\\^a(y)'],
    [[ruby(text('^a')), text(' z')], '\\^a(y) z'],
    [[caps(text('^a'))], '\\^a'],
    [[caps(text('^')), text('a')], '\\^a'],
    [[text(''), caps(), ruby(text('^a'))], '\\^a(y)'],
    [[ruby(text('a^b'))], 'a^b(y)'],
    [[ruby(), text('^a')], '(y)^a'],
  ])('%j', (children, label) => {
    const [source] = written(link(...children))
    expect(source).toBe(`[${label}](/u)\n`)
    expect(parse(source).children[0]).toMatchObject({ type: 'paragraph', children: [{ type: 'link', href: '/u' }] })
  })

  it('reports only the ruby', () => {
    expect(written(link(ruby(text('^a'))))[1]).toEqual(['structure-unspellable /children/0'])
    expect(written({ type: 'span', attrs: { classes: ['c'] }, children: [ruby(ruby(text('^a')))] })[0]).toBe('[\\^a(y)(y)]{.c}\n')
  })

  it('C2-I-089: in a note the caret stays bare, also where another node is lost', () => {
    expect(written({ type: 'inline_footnote', children: [link(ruby(text('^a')))] })[0]).toBe('^[[^a(y)](/u)]\n')
    expect(written({ type: 'inline_footnote', children: [link(text('^a')), caps(text('z'))] })[0]).toBe('^[[^a](/u)z]\n')
  })

  it('C2-I-077: a line comment that takes the closer of the note leaves the caret its backslash', () => {
    const comment: Inline = { type: 'comment', form: 'line', value: 'z' }
    expect(written({ type: 'inline_footnote', children: [link(text('^a')), caps(text('x')), comment] })[0]).toBe('^[[\\^a](/u)x %% z]\n')
  })

  it('C2-I-087: behind an open text note a lone caret stays bare', () => {
    expect(written(text('x^['), link(caps(text('^'))))[0]).toBe('x^[[^](/u)\n')
    expect(written(text('x^['), link(caps(text('^a'))))[0]).toBe('x^[[\\^a](/u)\n')
  })
})
