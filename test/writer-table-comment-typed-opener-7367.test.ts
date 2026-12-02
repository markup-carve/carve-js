import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual, write } from '../src/index.ts'

function readsBack(source: string): { output: string, codes: string[], same: boolean } {
  const result = formatWithDiagnostics(source)
  return {
    output: result.source,
    codes: result.diagnostics.map((entry) => entry.code),
    same: treesEqual(parse(source), parse(result.source)),
  }
}

describe('C2-W-154, C2-W-005: a list ending in a table and a blank-separated comment before a typed opener (carve#7367)', () => {
  it('writes the one-space departure, which reads back, without a loss diagnostic', () => {
    const source = ' . q\n   | x |\n\n%% x\n ---toml\n'
    const expected = ' . q\n\n   | x |\n\n   %% x\n\n ---toml\n'
    expect(readsBack(source)).toEqual({ output: expected, codes: [], same: true })
    expect(write(parse(source))).toBe(expected)
    expect(readsBack(expected).output).toBe(expected)
  })

  it.each([
    ['a heading', ' - q\n\n   = h\n\n %% x\n ---toml\n', 'list'],
    ['a table with a caption', ' 1. q\n    | x |\n    ^ cap\n\n %% x\n ---toml\n', 'list'],
    ['a nested list ending in a table', ' - a\n   - q\n     | x |\n\n %% x\n ---toml\n', 'list'],
    ['a description ending in a table', ' :: t\n : q\n   | x |\n\n %% x\n ---toml\n', 'definition_list'],
    ['a blank line between two comments', ' - q\n   | x |\n   %% x\n\n   %% y\n ---toml\n', 'list'],
  ])('keeps the paragraph below %s', (_name, source, container) => {
    const result = readsBack(source)
    expect(parse(source).children.map((node) => node.type)).toEqual([container, 'paragraph'])
    expect(result).toMatchObject({ codes: [], same: true })
    expect(result.output.endsWith('\n\n ---toml\n')).toBe(true)
  })

  it('keeps the direct spelling where no blank line stands before the comment (CC-1658)', () => {
    expect(readsBack('- | x |\n  %% x\n---toml\n')).toEqual({ output: '- | x |\n  %% x\n---toml\n', codes: [], same: true })
    expect(readsBack('- | a | b |\n---yaml\nk: v\n---\n').output).toBe('- | a | b |\n---yaml\nk: v\n---\n')
  })
})
