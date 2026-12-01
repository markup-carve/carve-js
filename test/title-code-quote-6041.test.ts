import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse, writeWithDiagnostics, type DocumentNode, type Inline } from '../src/index.ts'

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
  find(tree.children)!.title = (parse(`${title}\n`).children[0] as { children: Inline[] }).children
  return tree
}

describe('C2-W-040, C2-W-117: siblings of a quoted code span in a container title read back', () => {
  it('imports the reproduction with one loss at the code value', () => {
    const html = '<aside class="admonition note"><p class="admonition-title"><code>x"y</code> tail</p><p>b</p></aside>'
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe('::: note "`x\\"y` tail"\nb\n:::\n')
    expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ['field-unspellable', '/children/0/title/0/value'],
    ])
  })

  it.each([
    ['::: note "T"\nb\n:::\n', '`x"y` tail', '::: note "`x\\"y` tail"\nb\n:::\n', '/children/0/title/0/value'],
    ['::: note "T"\nb\n:::\n', '`x"y` *s* tail', '::: note "`x\\"y` *s* tail"\nb\n:::\n', '/children/0/title/0/value'],
    ['::: note "T"\nb\n:::\n', 'a `x"y` _e_ b', '::: note "a `x\\"y` _e_ b"\nb\n:::\n', '/children/0/title/1/value'],
    ['::: box "T"\nb\n:::\n', '`x"y` tail', '::: box "`x\\"y` tail"\nb\n:::\n', '/children/0/title/0/value'],
    ['- x\n\n  ::: tip "T"\n  b\n  :::\n', '`a"b"c` tail', '- x\n\n  ::: tip "`a\\"b\\"c` tail"\n  b\n  :::\n',
      '/children/0/children/0/children/1/title/0/value'],
    ['> ::: note "T"\n> b\n> :::\n', '`x"y` [l](/u) z', '> ::: note "`x\\"y` [l](/u) z"\n> b\n> :::\n',
      '/children/0/children/0/title/0/value'],
  ])('%j with %j', (source, title, expected, path) => {
    const result = writeWithDiagnostics(titled(source, title))
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([['field-unspellable', path]])
  })
})
