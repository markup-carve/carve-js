import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, parse, treesEqual } from '../src/index.ts'
import { writeTreeWithStats, type WriterPath } from '../src/write.ts'

function formatBy(source: string, path: WriterPath): string {
  const parsed = parseWithLayout(source, { extensions: [] })
  return writeTreeWithStats(parsed.tree, { layout: parsed.layout }, path, false).output.source
}

// carve-js#6440 (C2-I-035, C2-W-088): a brace line of text that is not a whole attribute line takes no escape either.
describe('an unclosed brace line below an escaped fence', () => {
  const cases: [string, string][] = [
    ['x\n\\:::\n\\{.c\n', 'x\n\\:::\n{.c\n'],
    ['x\n\\:::\n{.c\n', 'x\n\\:::\n{.c\n'],
    ['x\n\\:::\n\\{.c .d\nv\n', 'x\n\\:::\n{.c .d\nv\n'],
    ['x\n\\:::\n\\{.c\n.d}\n', 'x\n\\:::\n{.c\n.d}\n'],
    ['x\n\\:::\n\\{.c}{\n', 'x\n\\:::\n{.c}{\n'],
    ['x\n\\:::\n\\{%c\n', 'x\n\\:::\n{%c\n'],
    ['> x\n> \\::: c\n> \\{k=v\n', '> x\n> \\::: c\n> {k=v\n'],
    ['- x\n  \\::::\n  \\{ .c\n', '- x\n  \\::::\n  { .c\n'],
  ]
  it.each(cases)('writes %j bare on the plan and the repair path', (input, expected) => {
    expect(format(input)).toBe(expected)
    expect(formatBy(input, 'repair')).toBe(expected)
    expect(formatBy(input, 'plan')).toBe(expected)
    expect(treesEqual(parse(expected), parse(input))).toBe(true)
  })

  it('keeps the escape where the brace line shares its line with an inline node', () => {
    const input = 'x\n\\:::\n\\{#id}\n'
    expect(format(input)).toBe(input)
    expect(formatBy(input, 'repair')).toBe(input)
  })
})
