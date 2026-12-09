import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format } from '../src/index.ts'
import { writeTreeWithStats, type WriterPath } from '../src/write.ts'

function formatBy(source: string, path: WriterPath): string {
  const parsed = parseWithLayout(source, { extensions: [] })
  return writeTreeWithStats(parsed.tree, { layout: parsed.layout }, path, false).output.source
}

// carve-js#6413 (CC-3339, C2-W-088): a brace line the bare parse holds as text takes no escape on either writer path.
describe('a brace line below an escaped fence', () => {
  const cases: [string, string][] = [
    ['x\n\\:::\n\\{.c}\n', 'x\n\\:::\n{.c}\n'],
    ['x\n\\:::\n\\{.c .d}\n', 'x\n\\:::\n{.c .d}\n'],
    ['> x\n> \\:::\n> \\{k=v}\n', '> x\n> \\:::\n> {k=v}\n'],
    ['- x\n  \\:::\n  \\{.c}\n', '- x\n  \\:::\n  {.c}\n'],
  ]
  it.each(cases)('writes %j bare on the plan and the repair path', (input, expected) => {
    expect(format(input)).toBe(expected)
    expect(formatBy(input, 'plan')).toBe(expected)
    expect(formatBy(input, 'repair')).toBe(expected)
  })

  it('keeps the escape of a brace line the bare parse reads as attributes', () => {
    const input = 'x\n\n\\{.c}\ny\n'
    expect(format(input)).toBe(input)
    expect(formatBy(input, 'repair')).toBe(input)
  })
})
