// Content that the Markdown export lost or changed for a GFM reader without a report.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { toMarkdown } from '../src/export/index.ts'
import { type DocumentNode, parse, render } from '../src/index.ts'
import { expectScansLinearly, perfIt } from './helpers/scaling.ts'

const markdown = (source: string): string => toMarkdown(parse(source), { strictLosses: true }).output
const html = (source: string): string => render(importDocument(markdown(source), { from: 'gfm' }).source)

describe('footnote labels', () => {
  it('keeps notes apart whose labels GFM takes for one', () => {
    expect(markdown('A[^a] B[^A]\n\n[^a]: alpha\n\n[^A]: beta')).toBe('A[^a] B[^A-2]\n\n[^a]: alpha\n[^A-2]: beta\n')
    expect(html('A[^a] B[^A]\n\n[^a]: alpha\n\n[^A]: beta')).toMatch(/alpha[\s\S]*beta/u)
  })

  it.each([['a b', 'a-b'], ['a\\]b', 'a-b'], ['a&b', 'a-b'], ['a\\*b', 'a-*b'], ['a`b', 'a-b'], ['<', '-'], ['*a|_é_', '*a|_é_']])(
    'writes the label %s as %s', (label, own) => {
      expect(markdown(`A[^${label}]\n\n[^${label}]: Hi`)).toBe(`A[^${own}]\n\n[^${own}]: Hi\n`)
      expect(html(`A[^${label}]\n\n[^${label}]: Hi`)).toContain('<sup')
    })

  it('gives no label twice', () => {
    expect(markdown('x[^a b] y[^A-B] z[^a-b-2] n^[inline]\n\n[^a b]: 1\n\n[^A-B]: 2\n\n[^a-b-2]: 3'))
      .toBe('x[^a-b-3] y[^A-B] z[^a-b-2] n[^1]\n\n[^1]: inline\n[^a-b-3]: 1\n[^A-B]: 2\n[^a-b-2]: 3\n')
  })

  it('leaves a reference without a note as typed', () => {
    expect(markdown('A[^a b]')).toBe('A\\[^a b\\]\n')
  })
})

it.each([['[f](dir\\\\)', '[f](dir\\\\)'], ['![f](dir\\\\)', '![f](dir\\\\)'], ['[f](dir\\\\ "t")', '[f](dir\\\\ "t")']])(
  'closes a destination that ends in a backslash: %s', (source, written) => {
    expect(markdown(source)).toBe(`${written}\n`)
    expect(html(source)).toBe(render(source))
  })

it('keeps list items past the nine digits of a marker', () => {
  expect(markdown('999999999. one\n. two\n. three')).toBe('999999999. one\n1. two\n1. three\n')
  expect(html('999999999. one\n. two').match(/<li>/gu)).toHaveLength(2)
})

it.each([[0, '\\!'], [2, '\\\\\\\\\\!'], [9, `${'\\\\'.repeat(9)}\\!`]])(
  'escapes a mark behind %i literal backslashes in nodes of their own', (count, written) => {
    const slash = { type: 'text' as const, value: '\\' }
    const link = { type: 'link' as const, href: 'u', children: [{ type: 'text' as const, value: 'x' }] }
    const children = [...Array.from({ length: count }, () => slash), { type: 'text' as const, value: '!' }, link]
    const tree: DocumentNode = { ...parse(''), children: [{ type: 'paragraph', children }] }
    expect(toMarkdown(tree).output).toBe(`${written}[x](u)\n`)
  })

perfIt('writes a long paragraph with marks in linear time', () => {
  const trees = new Map<string, DocumentNode>()
  expectScansLinearly((source) => {
    let tree = trees.get(source)
    if (tree === undefined) trees.set(source, tree = parse(source))
    toMarkdown(tree)
  }, 'A paragraph with *one* mark in each line.\n', { smallRepeats: 4000 })
})
