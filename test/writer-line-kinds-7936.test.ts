// carve#7936, ruled option 3: each shape takes the first C2-W-088 candidate that reads back.
import { expect, it } from 'vitest'
import { format, parse, treesEqual } from '../src/index.ts'
import { parseWithLayout } from '../src/api.ts'
import { writeTreeWithStats } from '../src/write.ts'

function paths(input: string): [string, string, string] {
  const parsed = parseWithLayout(input)
  const write = (path: 'plan' | 'repair'): string =>
    writeTreeWithStats(parsed.tree, { layout: parsed.layout }, path, false, undefined, input).output.source
  return [format(input), write('plan'), write('repair')]
}

// Shape D: the bare parse reads both brace lines as attribute lines of the list, so the line kind `{` they
// report escapes every brace line of the paragraph, as the line kinds `|` and `-` escape theirs.
it.each([
  ['x\n\\| a |\n\\{.c}\n\\{.d}\n- w\n', 'x\n\\| a |\n\\{.c}\n\\{.d}\n\\- w\n'],
  ['\\# h\n\\{.c}\n\\{.d}\n- w\n', '\\# h\n\\{.c}\n\\{.d}\n\\- w\n'],
  ['\\[a]: /u\n\\{.c}\n\\{.d}\n- w\n', '\\[a]: \\/u\n\\{.c}\n\\{.d}\n\\- w\n'],
  ['> x\n> \\| a |\n> \\{.c}\n> \\{.d}\n> - w\n', '> x\n> \\| a |\n> \\{.c}\n> \\{.d}\n> \\- w\n'],
])('C2-W-088: a reported brace line kind escapes every brace line %j', (input, expected) => {
  expect(paths(input)).toEqual([expected, expected, expected])
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

// Shape E: escaping both fence lines in the bare round lets the reported openers read back, and the attribute
// line that attaches to nothing stays bare (C2-I-035, CC-3339).
it.each([
  ['\\::: c\n\\:::\n\\{-a-}\n\\{.e}\n', '\\::: c\n\\:::\n\\{-a-}\n{.e}\n'],
  ['\\::: c\n\\:::\n\\{%c%}\n\\{.e}\n', '\\::: c\n\\:::\n\\{%c%}\n{.e}\n'],
  ['\\::: c\n\\:::\n\\{^a^}\n\\{.e}\n', '\\::: c\n\\:::\n\\{^a^}\n{.e}\n'],
  ['> \\::: c\n> \\:::\n> \\{-a-}\n> \\{.e}\n', '> \\::: c\n> \\:::\n> \\{-a-}\n> {.e}\n'],
])('C2-W-088: an unclaimed attribute line below an escaped fence pair stays bare %j', (input, expected) => {
  expect(paths(input)).toEqual([expected, expected, expected])
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

// carve#7935: below a later escaped fence pair a brace line that its block claims keeps its escape.
it.each([
  ['x\n\\::: c\n\\:::\n\\{.c}\nv\n', 'x\n\\::: c\n\\:::\n\\{.c}\nv\n'],
  ['x\n\\::: c\n\\:::\n\\{#id}\n', 'x\n\\::: c\n\\:::\n\\{#id}\n'],
  ['x\n\\::: c\n\\:::\n\\{.c}\n', 'x\n\\::: c\n\\:::\n{.c}\n'],
])('C2-W-088: a brace line below a later fence pair %j', (input, expected) => {
  expect(paths(input)).toEqual([expected, expected, expected])
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})
