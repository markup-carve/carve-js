// carve-js#6448, #6449: C2-W-125 row one escapes the brace glued before a tag or mention, also on a later line.
import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  ['x\n\\- y\n\\{#id .c}\n', 'x\n- y\n\\{#id .c}\n'],
  ['x\n\\# h\n\\{#id .c}\n', 'x\n# h\n\\{#id .c}\n'],
  ['> x\n> \\- y\n> \\{#id .c}\n', '> x\n> - y\n> \\{#id .c}\n'],
  ['x\n\\{#id .c}\n', 'x\n\\{#id .c}\n'],
  ['x \\{#id .c}\n', 'x \\{#id .c}\n'],
  ['x\n\\{#id .c} z\n', 'x\n\\{#id .c} z\n'],
  // carve#7959: row one applies below a line break too (the carve#7935 ruling, CC-3507).
  ['x\n\\{#id}\n', 'x\n\\{#id}\n'],
  ['- x\n  \\* * *\n  \\{#id .c}\n', '- x\n  \\* \\* *\n  \\{#id .c}\n'],
  ['{\\{#i} a\n{\\{#i} a\n', '{\\{#i} a\n{\\{#i} a\n'],
  [':\n\\:::\n(\n', '\\:\n\\:::\n\\(\n'],
])('writes %j as %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})

// C2-I-092: only a character that continues the name reads on into a tag, so the brace escape cannot help there.
it.each([
  ['x \\{#id}x\n', 'x \\{#id}x\n'],
  ['x \\{#id.c}\n', 'x {#id.c}\n'],
])('a name that reads on keeps its other repair %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})
