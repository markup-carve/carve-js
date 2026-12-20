import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, parse, treesEqual } from '../src/index.ts'
import { writeTreeWithStats, type WriterPath } from '../src/write.ts'

function formatBy(source: string, path: WriterPath): string {
  const parsed = parseWithLayout(source, { extensions: [] })
  return writeTreeWithStats(parsed.tree, { layout: parsed.layout }, path, false).output.source
}

// carve-js#6440 (C2-I-035, C2-W-088): C2-W-146 now escapes only the candidates that block-marker-as-text reports.
describe('an unclosed brace line below an escaped fence', () => {
  const cases: [string, string][] = [
    ['x\n\\:::\n\\{.c\n', 'x\n\\:::\n\\{.c\n'],
    ['x\n\\:::\n{.c\n', 'x\n\\:::\n\\{.c\n'],
    ['x\n\\:::\n\\{.c .d\nv\n', 'x\n\\:::\n\\{.c .d\nv\n'],
    ['x\n\\:::\n\\{.c\n.d}\n', 'x\n\\:::\n\\{.c\n.d}\n'],
    ['x\n\\:::\n\\{.c}{\n', 'x\n\\:::\n\\{.c}{\n'],
    ['x\n\\:::\n\\{%c\n', 'x\n\\:::\n{%c\n'],
    ['> x\n> \\::: c\n> \\{k=v\n', '> x\n> \\::: c\n> \\{k=v\n'],
    ['- x\n  \\::::\n  \\{ .c\n', '- x\n  \\::::\n  { .c\n'],
    ['x\n\\:::\n\\{#id\n', 'x\n\\:::\n\\{#id\n'],
    ['x\n\\:::\n\\{#id x\n', 'x\n\\:::\n\\{#id x\n'],
    ['x\n\\::: c\n\\:::\n\\{.c\n', 'x\n\\::: c\n\\:::\n\\{.c\n'],
    ['x\n\\::: c\n\\:::\n\\{.c}\n', 'x\n\\::: c\n\\:::\n{.c}\n'],
    ['> x\n> \\::: c\n> \\:::\n> \\{%c\n', '> x\n> \\::: c\n> \\:::\n> {%c\n'],
  ]
  it.each(cases)('writes %j on the plan and the repair path', (input, expected) => {
    expect(format(input)).toBe(expected)
    expect(formatBy(input, 'repair')).toBe(expected)
    expect(formatBy(input, 'plan')).toBe(expected)
    expect(treesEqual(parse(expected), parse(input))).toBe(true)
  })

  it.each(['x\n\\:::\n\\{#id}\n', 'x\n\\:::\n\\{#id}{\n'])('keeps the escape where the bare brace would take the tag into its text %j', (input) => {
    expect(format(input)).toBe(input)
    expect(formatBy(input, 'repair')).toBe(input)
  })
})
