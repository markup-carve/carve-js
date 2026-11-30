import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `djotToCarve`.
const cases: [string, string][] = [
  ['![alt text][missing]\n\n[link text][missing]\n', '![alt text][missing]\n\n[link text][missing]\n'],
  ['[x][]\n', '[x][]\n'],
  ['[*a* b][] and [*a*][m]\n', '[*a* b][] and [*a*][m]\n'],
  ['![a *b*][]\n', '![a b][]\n'],
  ['[t][MiSSing]{.c}\n', '[t][MiSSing]{.c}\n'],
  ['[x][ ] ![*a*][ ]\n', '[x][ ] ![a][ ]\n'],
  ['> [x][y] `c`\n', '> [x][y] `c`\n'],
  ['| [a][b] | `c` |\n', '| [a][b] | `c` |\n'],
  ['t[^n]\n\n[^n]: [q][r]\n', 't[^n]\n\n[^n]: [q][r]\n'],
  ['[t][toString] ![a][constructor]\n', '[t][toString] ![a][constructor]\n'],
]

describe('carve-js#5909: Djot import keeps an unresolved reference link or image', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected) => {
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(expected)
    expect(result.diagnostics).toEqual([])
  })

  it('leaves a resolved reference as it was', () => {
    expect(importDocument('[x][y] [z][]\n\n[y]: /u\n', { from: 'djot' }).source).toBe('[x](/u) [z][]\n')
  })
})
