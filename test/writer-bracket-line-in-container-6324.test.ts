// carve-php#6324 case 4: a bracket-led paragraph line that the bare parse places in a later container.
import { expect, it } from 'vitest'
import { format, parse, treesEqual } from '../src/index.ts'
import { parseWithLayout } from '../src/api.ts'
import { writeTreeWithStats } from '../src/write.ts'

function bothPaths(input: string): [string, string] {
  const parsed = parseWithLayout(input)
  const write = (path: 'plan' | 'repair'): string =>
    writeTreeWithStats(parsed.tree, { layout: parsed.layout }, path, false, undefined, input).output.source
  return [write('plan'), write('repair')]
}

// C2-B-081, C2-W-088: inside a container a definition-shaped line is text, so only the colon fence kind is reported.
it.each([
  ['> \\[a]: /u\n> \\:::\n> \\[a]: /u\n', '> [a]: /u\n> \\:::\n> [a]: /u\n'],
  ['> x\n> \\:::\n> [a]: /u\n', '> x\n> \\:::\n> [a]: /u\n'],
  ['- x\n  \\::::\n  [a]: /u "t"\n', '- x\n  \\::::\n  [a]: \\/u "t"\n'],
  ['> > y\n> > \\::: c\n> > [a]\n> > [c]: /w\n', '> > y\n> > \\::: c\n> > [a]\n> > [c]: /w\n'],
  ['- \\[a]: /u\n  \\::::\n  [^1]: x\n  v\n', '- [a]: \\/u\n  \\::::\n  [^1]: x\n  v\n'],
])('C2-W-088: no bracket escape on a line of a later container %j', (input, expected) => {
  expect(bothPaths(input)).toEqual([expected, expected])
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

// C2-W-088: a line of another kind in the later container keeps its escape.
it.each([
  ['x\n\\:::\n\\+\n', 'x\n\\:::\n\\+\n'],
  ['> x\n> \\:::\n> \\# h\n', '> x\n> \\:::\n> \\# h\n'],
])('C2-W-088: a non-bracket line of a later container keeps its escape %j', (input, expected) => {
  expect(format(input)).toBe(expected)
})

it.each([
  ['x\n\\:::\n\\{.c}\n', 'x\n\\:::\n{.c}\n'],
  ['> x\n> \\:::\n> \\{.c}\n', '> x\n> \\:::\n> {.c}\n'],
  ['x\n\\:::\n\\{.c}\nv\n', 'x\n\\:::\n\\{.c}\nv\n'],
  ['x\n\\:::\n\\{#id}\n', 'x\n\\:::\n\\{#id}\n'],
])('C2-W-088: a later brace line takes an escape only when its block claims the line %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})
