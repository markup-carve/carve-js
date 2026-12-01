import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format, parse, writeWithDiagnostics, type DocumentNode, type Inline } from '../src/index.ts'

function titled(source: string, title: string): DocumentNode {
  const tree = parse(source)
  const find = (nodes: readonly object[]): { title?: Inline[] } | undefined => {
    for (const node of nodes) {
      if ('title' in node) return node as { title?: Inline[] }
      const found = 'children' in node ? find(node.children as object[]) : undefined
      if (found !== undefined) return found
    }
    return undefined
  }
  const holder = find(tree.children)!
  holder.title = (parse(`${title}\n`).children[0] as { children: Inline[] }).children
  return tree
}

describe('C2-W-040: a quote of markup in a container title takes a backslash', () => {
  it('imports a link title in an admonition title with escaped quotes', () => {
    const html = '<aside class="admonition note"><p class="admonition-title"><a href="/x" title="t">l</a></p><p>b</p></aside>'
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe('::: note "[l](/x \\"t\\")"\nb\n:::\n')
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
    expect(format(result.source)).toBe(result.source)
  })

  it.each([
    ['::: note "T"\nb\n:::\n', '[l](/x "t")', '::: note "[l](/x \\"t\\")"\nb\n:::\n'],
    ['::: box "T"\nb\n:::\n', '[s]{k="v w"}', '::: box "[s]{k=\\"v w\\"}"\nb\n:::\n'],
    ['- x\n\n  ::: tip "T"\n  b\n  :::\n', '[l](/x "t")', '- x\n\n  ::: tip "[l](/x \\"t\\")"\n  b\n  :::\n'],
    ['> ::: note "T"\n> b\n> :::\n', '[s]{k="v w"}', '> ::: note "[s]{k=\\"v w\\"}"\n> b\n> :::\n'],
  ])('%j with %j', (source, title, expected) => {
    const result = writeWithDiagnostics(titled(source, title))
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
  })

  it.each([
    ['::: note "a \\"q\\" b"\nb\n:::\n'],
    ['::: note "a\\\\\\"b"\nb\n:::\n'],
    ['::: note "`x\\"y`"\nb\n:::\n'],
  ])('keeps an already escaped title %j', (source) => {
    const result = writeWithDiagnostics(parse(source))
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })
})
