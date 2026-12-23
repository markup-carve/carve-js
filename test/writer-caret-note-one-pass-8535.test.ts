import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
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

  it.each(['^\\[] [\\^ b](u)', '^\\[a][\\^b](u)', '^\\[a][\\^b](u) \\[', '^\\[a][\\^b](u)\\[a](u)', '^[a\\][^](u)\\]\\]',
    '^[a\\][^[b]](u)', '^\\[a][\\^b]{.c}', '^[a\\][\\^b](u)[\\^][x][^][]'])('agrees with the reference procedure on %j', (source) => {
    expect(checkWriter(source)).toBeNull()
  })
})
