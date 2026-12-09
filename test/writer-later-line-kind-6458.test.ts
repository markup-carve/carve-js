// carve-js#6458: the bare comparison goes on from the next line of the paragraph behind a line that opened a block.
import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../src/index.ts'

it.each([
  ['\\# h\nx #a\\-é\n\\# h\n', '\\# h\nx #a\\-é\n\\# h\n'],
  ['\\# h\nx \\{#a} z\n\\# h\n', '\\# h\nx \\{#a} z\n\\# h\n'],
  ['\\# h\nx @a\\-b\nx @a\\-b\n\\# h\n', '\\# h\nx @a\\-b\nx @a\\-b\n\\# h\n'],
  ['- \\# h\n  x #a\\-é\n  \\# h\n', '- \\# h\n  x #a\\-é\n  \\# h\n'],
  // The opener line continues into the paragraph of a quote or a div.
  ['\\> q\nx #a\\-é\n\\> q\n', '\\> q\nx #a\\-é\n\\> q\n'],
  ['\\::: n\nx #a\\-é\n\\: d\n', '\\::: n\nx #a\\-é\n\\: d\n'],
  // A later line opens the block; the comparison reports its kind before it goes on below.
  ['x #a\\-é\n\\::: n\nx #a\\-é\n\\: d\n', 'x #a\\-é\n\\::: n\nx #a\\-é\n\\: d\n'],
  ['x @a\\-b\n\\::: n\nx @a\\-b\n\\: d\n', 'x @a\\-b\n\\::: n\nx @a\\-b\n\\: d\n'],
  // C2-W-125 row one: a construct on another line of the paragraph does not keep the brace before a tag from its row.
  ['x \\{#a} z\n\\# h #b\\-c\n', 'x \\{#a} z\n# h #b\\-c\n'],
  ['x \\{#a} z\n\\[^a]: n\nx \\{#a} z\n\\# h\n', 'x \\{#a} z\n\\[^a]: n\nx \\{#a} z\n# h\n'],
  ['\\# h\nx \\{#a} z\n\\# h #b\\-c\n', '\\# h\nx \\{#a} z\n\\# h #b\\-c\n'],
])('writes %j as %j', (input, expected) => {
  expect(format(input)).toBe(expected)
  expect(write(parse(input))).toBe(expected)
  expect(treesEqual(parse(expected), parse(input))).toBe(true)
  expect(format(expected)).toBe(expected)
})
