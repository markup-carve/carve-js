// carve#7975: a C2-W-125 repair on a line that opened a block in the bare parse joins the bulk candidate, so a later
// line of the same line kind keeps its bulk escape. carve#7976: no closer escape beside a colon line.
import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  ['\\# h #b\\-c\nx \\{#a} z\n\\# h #b\\-c\n'],
  ['\\# #b\\-c\nx \\{#a} z\n\\# h #b\\-c\n'],
  ['\\## h @a\\-b\nx \\{#a} z\n\\# h #b\\-c\n'],
  ['- \\# h #b\\-c\n  x \\{#a} z\n  \\# h #b\\-c\n'],
  ['> \\# h #b\\-c\n> x \\{#a} z\n> \\# h #b\\-c\n'],
  // A construct on the opened line reports its kind as the bare parse holds it.
  ['\\# h \\[^a]\nx \\{#a} z\n\\# h #b\\-c\n'],
  // The opened line is a div opener, whose content the bare parse reads as attributes.
  ['\\::: h #b\\-c\n\\: d\n'],
  ['\\::: h #b\\-c\nx \\{#a} z\n\\: d\n'],
  // A later line opens a heading below an attribute line.
  ['\\# h\n\\{#a}\n\\# h #b\\-c\n'],
  ['\\{#a}\n\\# h #b\\-c\n\\# h #b\\-c\n'],
  ['\\{.c}\n\\## h #b\\-c\n\\# h #b\\-c\n'],
  ['\\{#a}\n\\::: h #b\\-c\nx \\{#a} z\n\\: d\n'],
  // A div below the paragraph's first line, an attribute line, reports its opener: no closer escape on the last line.
  ['\\{#a}\n\\::: x \\{#a} z\n\\{#a}\n'],
  // Inside the div that line one opened, its opener gives no kind: once that line is escaped it continues the paragraph.
  ['\\::: h\n\\{#a}\n# h #b\\-c\n'],
  // carve#7976
  ['\\{#a}\n\\: d\n\\{#a}\n', '\\{#a}\n: d\n\\{#a}\n'],
])('writes %j', (input, expected = input) => {
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
  expect(format(expected)).toBe(expected)
})
