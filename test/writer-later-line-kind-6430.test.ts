import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual } from '../src/index.ts'

// C2-W-088: a block opener at the start of a later line reports its line kind, so every line of the
// paragraph that starts with that character takes the backslash in the same round.
describe('a later-line block opener reports its line kind (carve-js#6430)', () => {
  const cases: [string, string][] = [
    [':\n\\:::\n|\n', '\\:\n\\:::\n|\n'],
    [
      '[^n]: intro\n- \n-   :: term\n-   :  definition\n\n     > quote\n\n\nsee[^n]\n',
      '[^n]: intro\n  \\-\n  \\-   \\:: term\n  \\-   :  definition\n\n  > quote\n\nsee[^n]\n',
    ],
    ['#\n~\n\\:::\n~~~\n', '#\n\\~\n\\:::\n\\~~~\n'],
  ]
  it.each(cases)('formats %j', (input, expected) => {
    expect(format(input)).toBe(expected)
    expect(treesEqual(parse(expected), parse(input))).toBe(true)
    expect(format(expected)).toBe(expected)
  })
})
