// Two writer repairs: a blank caret label at the end of a link, and a pair whose own mark stands between two texts.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, write, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const doc = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

describe('C2-W-125 case five: a blank caret label that ends a link keeps its bracket bare (carve#8451)', () => {
  it.each([
    ['[\\][^]()', '[\\][^]()\n'],
    ['[\\]\\[^]()', '[\\][^]()\n'],
    ['[\\][^ ](u)', '[\\][^ ](u)\n'],
    ['[\\][^]{.c}', '[\\]\\[^]{.c}\n'],
    ['[[\\][^](u)](v)', '[[\\][^](u)](v)\n'],
    ['[a[^]()', '[a[^]()\n'],
  ])('writes %j with the closer escaped only', (source, expected) => {
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(write(parse(source))).toBe(expected)
    expect(treesEqual(parse(expected), parse(source))).toBe(true)
  })

  it.each([
    [[']a[', '^'], '[\\]a[^](u)\n'],
    [[']a[^', ''], '[\\]a[^](u)\n'],
    [[']a[', '^', ' '], '[\\]a[^ ](u)\n'],
  ])('reads the label across the texts %j', (values, expected) => {
    const tree = doc({ type: 'link', href: 'u', children: values.map(text) })
    expect(writeWithDiagnostics(tree)).toEqual({ source: expected, diagnostics: [] })
    expect(format(expected)).toBe(expected)
  })
})

describe('C2-A-040, C2-W-069: a pair is braced by its content, however its texts are split (carve#8416)', () => {
  it.each([
    ['strong', '*', ['x*', 'v'], '{*x*v*}'],
    ['strong', '*', ['x', '*v'], '{*x*v*}'],
    ['strong', '*', ['x*', '', 'v'], '{*x*v*}'],
    ['strong', '*', ['a ', 'x*', 'v', ' b'], '{*a x*v b*}'],
    ['strong', '*', ['x*', ' v'], '{*x* v*}'],
    ['emphasis', '/', ['x/', 'v'], '{/x/v/}'],
    ['strong', '*', ['x', 'v'], '*xv*'],
  ] as const)('writes %s around %j as one text', (type, _mark, values, expected) => {
    const split = writeWithDiagnostics(doc({ type, children: values.map(text) }))
    const whole = writeWithDiagnostics(doc({ type, children: [text(values.join(''))] }))
    expect(split).toEqual({ source: `${expected}\n`, diagnostics: [] })
    expect(whole.source).toBe(split.source)
    expect(format(split.source)).toBe(split.source)
  })

  it('keeps the loss of small caps behind the mark', () => {
    const written = writeWithDiagnostics(doc({ type: 'strong', children: [text('x*'), { type: 'small_caps', children: [text('v')] }] }))
    expect(written.source).toBe('{*x*v*}\n')
    expect(written.diagnostics.map((entry) => [entry.code, entry.path])).toEqual(
      [['structure-unspellable', '/children/0/children/0/children/1']])
  })
})
