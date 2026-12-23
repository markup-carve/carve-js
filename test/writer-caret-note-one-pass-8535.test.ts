import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { checkWriter } from './support/writer-checks.ts'

describe('caret links behind a text note take one pass (carve#8535)', () => {
  it.each([
    ['a collapsed reference behind a link that is none',
    '^[a\\][\\^b](u)[\\^][x][^][]', '^[a\\][\\^b](u)[\\^][x][^][]'],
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

  it('keeps every node where the opener cannot take the backslash before a hard break', () => {
    const tree = parse('^[\\]^[\\]\\[\\][\\^\\\n](u)*\\[^b\\]\\]*[^][]')
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })

  it('writes a label ending at a hard break as before', () => {
    const tree = parse('^[\\][\\^\\\n](u)[^] [\\^][x][')
    const { source } = writeWithDiagnostics(tree)
    expect(format(source)).toBe(source)
    expect(treesEqual(parse(source), tree)).toBe(true)
  })

  it('keeps a caret bare where its backslash loses a node', () => {
    const tree = parse('^[\\]^[\\][][^b](u)[^][][^][]')
    const result = writeWithDiagnostics(tree)
    expect(result).toEqual({ source: '^[\\]^[\\]\\[\\][^b](u)[^][][^][]\n', diagnostics: [] })
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })

  it.each(['^\\[] [\\^ b](u)', '^\\[a][\\^b](u)', '^\\[a][\\^b](u) \\[', '^\\[a][\\^b](u)\\[a](u)', '^[a\\][^](u)\\]\\]',
    '^[a\\][^[b]](u)', '^\\[a][\\^b]{.c}',
    '^[a\\][\\^b](u)[\\^][x][^][]', '^[a\\]^[[^]\n\n[ ^]: u\n'])('agrees with the reference procedure on %j', (source) => {
    expect(checkWriter(source)).toBeNull()
  })
})
