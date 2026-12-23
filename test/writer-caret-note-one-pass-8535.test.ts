import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, Node } from '../src/ast.ts'
import { checkWriter } from './support/writer-checks.ts'

describe('caret links behind a text note take one pass (carve#8535, carve#8536)', () => {
  it.each([
    ['a collapsed reference behind a link that is none', '^[a\\][\\^b](u)[\\^][x][^][]', '^[a\\][\\^b](u)[\\^][x][^][]'],
    ['a hard break behind the caret', '^[a\\][\\^b](u)[\\^\\\n][x]', '^\\[a][\\^b](u)[\\^\\\n][x]'],
    ['a hard break behind a lone caret', '^[a\\][\\^\\\n](u)', '^\\[a][\\^\\\n](u)'],
    ['a bare hard break in a hard-break block', '::: \\\n^[a\\][^\n](v)\n:::', '::: \\\n^[a\\][^\n](v)\n:::'],
    ['a soft break behind the caret', '^[a\\][^\n](u)', '^[a\\][^\n](u)'],
  ])('writes %s from the tree as fmt does', (_name, source, expected) => {
    const tree = parse(source)
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics).toEqual([])
    expect(result.source).toBe(`${expected}\n`)
    expect(format(result.source)).toBe(result.source)
    expect(format(source)).toBe(result.source)
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })

  it.each([
    ['behind a caret link', '^[a\\][x](u)[\\^b](u)[\\ \r', '^\\[a][x](u)[\\^b](u)\\[\u00a0\n'],
    ['behind a link', '[a\\][x](u)[\\ \r', '\\[a][x](u)\\[\u00a0\n'],
    ['before a soft break', '[a\\][x](u)[\\ \r\r\nb', '\\[a][x](u)\\[\u00a0\nb\n'],
    ['in a heading', '= [a\\][x](u)[\\ \r', '= \\[a][x](u)\\[\u00a0\n'],
    ['in a list item', '- [a\\][x](u)[\\ \r', '- \\[a][x](u)\\[\u00a0\n'],
  ])('escapes a bracket before a lost space %s', (_name, source, expected) => {
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map(({ code }) => code)).toEqual(['structure-unspellable', 'field-unspellable'])
    expect(format(result.source)).toBe(result.source)
    expect(writeWithDiagnostics(parse(source)).source).toBe(expected)
  })

  it('spells a hard break shared with a hard-break block by the block around it', () => {
    const tree = (shared: boolean): DocumentNode => {
      const first: Node = { type: 'hard_break' }
      const link = (hard: Node): Node => ({ type: 'link', href: 'u', children: [{ type: 'text', value: '^' }, hard] }) as Node
      const line = (hard: Node): Node => ({ type: 'paragraph', children: [{ type: 'text', value: '^[a]' }, link(hard)] }) as Node
      const below = line(shared ? first : { type: 'hard_break' })
      return { type: 'document', astVersion: '3.0', children: [line(first), { type: 'div', attrs: { classes: ['hardbreaks'] }, children: [below] }] } as DocumentNode
    }
    const { source } = writeWithDiagnostics(tree(true))
    expect(source).toBe(writeWithDiagnostics(tree(false)).source)
    expect(source).toBe('^\\[a][\\^\\\n](u)\n\n::: \\\n^[a\\][^\n](u)\n:::\n')
    expect(format(source)).toBe(source)
  })

  it('leaves the closers behind a caret pair to the rounds beside a lost space', () => {
    const { source } = formatWithDiagnostics('^\\[a][x](u)[\\^](v)[\\^x]\\ \r')
    expect(source).toBe('^[a\\][x](u)[\\^](v)\\[^x\\]\u00a0\n')
    expect(format(source)).toBe(source)
  })

  it.each(['^\\[] [\\^ b](u)', '^\\[a][\\^b](u)', '^\\[a][\\^b](u) \\[', '^\\[a][\\^b](u)\\[a](u)', '^[a\\][^](u)\\]\\]',
    '^[a\\][^[b]](u)', '^\\[a][\\^b]{.c}', '^[a\\][\\^b](u)[\\^][x][^][]'])('agrees with the reference procedure on %j', (source) => {
    expect(checkWriter(source)).toBeNull()
  })
})
