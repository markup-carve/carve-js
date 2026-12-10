// carve-js#6447: a list-shaped line below the tag brace adds no closer escape; row one of C2-W-125 holds (CC-3507).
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

it.each([
  ['x\n\\::: c\n\\:::\n\\{#id}\n- v\n', 'x\n\\::: c\n\\:::\n\\{#id}\n\\- v\n'],
  ['x\n\\:::: c\n\\::::\n\\{#id}\n- v\n', 'x\n\\:::: c\n\\::::\n\\{#id}\n\\- v\n'],
  ['x\n\\``` c\n\\```\n\\{#id}\n- v\n', 'x\n\\``` c\n\\```\n\\{#id}\n\\- v\n'],
  ['x\n\\::: c\n\\:::\n\\{#id}\n* v\n', 'x\n\\::: c\n\\:::\n\\{#id}\n\\* v\n'],
  ['x\n\\::: c\n\\:::\n\\{#id}\n1. v\n', 'x\n\\::: c\n\\:::\n\\{#id}\n1\\. v\n'],
  ['x\n\\::: c\n\\:::\n\\{#id}\n- v\n- w\n', 'x\n\\::: c\n\\:::\n\\{#id}\n\\- v\n\\- w\n'],
  ['x\n\\::: c\n\\:::\n\\{#a}{.b}\n- v\n', 'x\n\\::: c\n\\:::\n\\{#a}{.b}\n\\- v\n'],
  ['x\n\\::: c\n\\:::\n\\{#id}\n# h\n', 'x\n\\::: c\n\\:::\n\\{#id}\n# h\n'],
])('C2-W-125 row one: a tag brace below an escaped fence keeps a bare closer before %j', (input, expected) => {
  expect(paths(input)).toEqual([expected, expected, expected])
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})
