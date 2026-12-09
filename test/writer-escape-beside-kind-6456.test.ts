// carve-js#6456, carve#7959: C2-W-125 escapes beside a reported line kind and below a line break.
import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  // A colon line kind does not repair the tag, so its row-six backslash stays in the bulk candidate.
  [':\nx #a\\-é\n\\:::\n', '\\:\nx #a\\-é\n\\:::\n'],
  [':\nx @a\\-é\n\\:::\n', '\\:\nx @a\\-é\n\\:::\n'],
  ['> :\n> x #a\\-é\n> \\:::\n', '> \\:\n> x #a\\-é\n> \\:::\n'],
  ['- -\n  x #a\\-é\n  \\- y\n', '- \\-\n  x #a\\-é\n  \\- y\n'],
  // Row one takes the brace glued before a tag on a later line, as on the first line.
  ['x\n\\{#id}\n', 'x\n\\{#id}\n'],
  ['x\n\\{#a}\\-é\n', 'x\n\\{#a}-é\n'],
  ['\\{#id}\nz\n', '\\{#id}\nz\n'],
  ['> x\n> \\{#id}\n', '> x\n> \\{#id}\n'],
  [':\n\\{#id}\n\\:::\n', '\\:\n\\{#id}\n\\:::\n'],
  // A kind that opens inside the note still repairs it, so the text behind it stays bare (carve#7701).
  ['^[\\` ];`', '^[\\` ];\\`\n'],
])('writes %j as %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
  expect(format(expected)).toBe(expected)
})
