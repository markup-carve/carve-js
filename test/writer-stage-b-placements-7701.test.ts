import { expect, it } from 'vitest'
import { format, parse, treesEqual } from '../src/index.ts'

// carve#7701: a reported backtick kind repairs the note, so the text behind it takes no case-six backslash.
it.each([
  ['^[\\` ];`', '^[\\` ];\\`\n'],
  ['^[\\` ].`', '^[\\` ].\\`\n'],
  ['^[\\` ]) `', '^[\\` ]) \\`\n'],
  ['> ^[\\` ]:`b`', '> ^[\\` ]:`b`\n'],
  ['[\\` ](/u);`', '[\\` ](/u);\\`\n'],
  // A backtick behind the note is a potential opener of the reported kind and keeps its backslash.
  ['^[\\` ]`', '^[\\` ]\\`\n'],
  ['^[\\` ]``b`', '^[\\` ]\\`\\`b`\n'],
])('%j is written %j', (source, expected) => {
  const written = format(source)
  expect(written).toBe(expected)
  expect(treesEqual(parse(written), parse(source))).toBe(true)
  expect(format(written)).toBe(written)
})
