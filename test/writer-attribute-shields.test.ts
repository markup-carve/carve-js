import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline, TextNode } from '../src/ast.ts'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { createWriter } from '../src/write-state.ts'
import { WORK_FLOOR, writeShieldedGroup } from '../src/write-repair-state.ts'
import { growthRatio } from './support/growth.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): DocumentNode => ({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

function expectRoundTrip(tree: DocumentNode): string {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics, source).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree), source).toBe(true)
  expect(format(source)).toBe(source)
  return source
}

describe('brackets of a quoted attribute that a later escape breaks up (carve#8405)', () => {
  it.each([
    '[{a="["}\\[a\\]\\[b\\]{a="]"}]{}',
    '^\\[{k="^["}[^]()[\\^]()',
    '^[[{k="]"}\\][^]()[^][]',
    '^[{a="^["}*[\\^]()*\\][\\^]()',
    '^[*\\]\'[*{{a="]"}[\\^][]',
    '^[*[^^{a=[}{b=]}/*[\\^](u)*^[[][\\^][]',
    '^[*[\\][^][]\\[*^[]]{}',
    '^[*[^][x][\\^](u)* [\\^][]',
  ])('keeps the parsed tree of %s', source => {
    expectRoundTrip(parse(source, { positions: false }))
  })

  it.each([
    '[][^](){a="\\["}',
    '{a="\\["}[^][]',
    '{a="\\["}[^][x]',
    '{a="\\]"}^[][^][x',
    '{[^][[^]()\\[]{a="["}',
    '[^][{{k="]]',
    '"{a="]"}',
  ])('keeps the text %s in every bracketed node', value => {
    const children = [text(value)]
    expectRoundTrip(paragraph({ type: 'span', children }))
    expectRoundTrip(paragraph({ type: 'link', href: 'u', children }))
    expectRoundTrip(paragraph({ type: 'inline_footnote', children }))
  })

  it('escapes text beside a complete attribute as before', () => {
    expect(expectRoundTrip(paragraph({ type: 'span', children: [text('"{a="]"}')] }))).toBe('[\\"{a=\\"\\]\\"}]{}\n')
  })

  it('asks once for a closer before several nested caret labels', () => {
    expectRoundTrip(parse('^[' + '\\]'.repeat(400) + '*' + '[\\^](u)'.repeat(400) + '*', { positions: false }))
  })

  it('charges every parse of a group it writes again', () => {
    const w = createWriter(null, false)
    const tree = paragraph({ type: 'small_caps', children: [text('[' + 'x'.repeat(9000))] })
    const stats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
    writeShieldedGroup(w, { path: 'plan', check: true, stats }, tree, 0, true)
    expect(w.work.chars).toBeGreaterThan(0)
    expect(w.work.spent).toBe(w.work.chars)
    expect(w.work.spent).toBeLessThan(WORK_FLOOR)
  })

  it('reads a long unfinished value in linear time', () => {
    const tree = (count: number) => paragraph({ type: 'span', children: [text('{k="' + '\\]'.repeat(count) + '[^]')] })
    const small = tree(1000)
    const large = tree(16000)
    const { ratio, times } = growthRatio(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large))
    expect(ratio, `${times.map(time => time.toFixed(1)).join(', ')} ms`).toBeLessThan(48)
  })
})

describe('text slots that cannot be coalesced in place (C2-A-161)', () => {
  const values = ['^', '[z', 'x']
  const expected = writeWithDiagnostics(paragraph(...values.map(text)))

  it.each([
    ['a fixed element', { configurable: false }],
    ['a read-only element', { writable: false }],
  ])('leaves %s alone', (_, descriptor) => {
    for (let at = 0; at < values.length; at++) {
      const children = values.map(text)
      const original = [...children]
      Object.defineProperty(children, at, descriptor)
      const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
      expect(writeWithDiagnostics(tree)).toEqual(expected)
      expect(children).toHaveLength(original.length)
      children.forEach((child, index) => { expect(child).toBe(original[index]) })
    }
  })

  it('reports a lost control character at its own leaf', () => {
    const { diagnostics } = writeWithDiagnostics(paragraph(text('^['), text('z\u0000')))
    expect(diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/1/value'])
  })

  it('keeps the identity of shared text beside a frozen slot', () => {
    const shared = text('-')
    const children = () => [text('-'), shared, text('-'), shared]
    const slot: Inline[] = children()
    Object.freeze(slot)
    const frozen: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: slot }] }
    expect(writeWithDiagnostics(frozen)).toEqual(writeWithDiagnostics(paragraph(...children())))
  })

  it('reads an element defined by a getter', () => {
    const children = values.map(text)
    const middle = text('[z')
    Object.defineProperty(children, 1, { get: () => middle, enumerable: true, configurable: true })
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
    expect(writeWithDiagnostics(tree)).toEqual(expected)
    expect(children[1]).toBe(middle)
  })
})
