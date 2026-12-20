// carve#7960, #7961, #7962: C2-W-125 row one and C2-W-088 line kinds where the bare parse reads tag brace lines.
import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  // carve#7960: two tags in one text brace are one stretch; row one escapes the brace and no `}`.
  ['\\{#id #b}\n', '\\{#id #b}\n'],
  ['a \\{#id #b} z\n', 'a \\{#id #b} z\n'],
  ['> \\{#i #j}\n', '> \\{#i #j}\n'],
  ['\\{#i @m #j}\n', '\\{#i @m #j}\n'],
  // carve#7961: below a tag brace line, a brace line the paragraph claims reports its own `{` kind.
  ['\\{#i}\n\\{.d}\nx\n', '\\{#i}\n\\{.d}\nx\n'],
  ['\\{#i}\n\\{.d}\n\\:::\n', '\\{#i}\n\\{.d}\n\\:::\n'],
  ['\\{#i}\n\\{k=v}\n\\{.e}\nx\n', '\\{#i}\n\\{k=v}\n\\{.e}\nx\n'],
  ['> \\{#i}\n> \\{.d}\n> x\n', '> \\{#i}\n> \\{.d}\n> x\n'],
  ['- \\{#i}\n  \\{.d}\n  x\n', '- \\{#i}\n  \\{.d}\n  x\n'],
  // Only the tag line is an attribute line in the bare parse: row one there, no kind, the rest compares line for line.
  ['\\{#i}\n\\{@m #n}\nx\n', '\\{#i}\n{@m #n}\nx\n'],
  ['\\{#i}\n\\{#d}\nx\n', '\\{#i}\n\\{#d}\nx\n'],
  // CC-3339: without a block below, the brace line attaches to nothing and stays bare.
  ['\\{#i}\n\\{.d}\n', '\\{#i}\n{.d}\n'],
  // carve#7962: the comparison goes on past a lengthened mention or tag (carve-js#6463).
  [':\nx @a\\_\n\\:::\n', '\\:\nx @a\\_\n\\:::\n'],
  [':\n#a\\_ y\n\\:::\n', '\\:\n#a\\_ y\n\\:::\n'],
])('writes %j as %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
})
