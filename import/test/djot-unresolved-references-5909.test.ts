import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

// Expected outputs are carve-js 0.1.17 `djotToCarve`.
const cases: [string, string, number][] = [
  ['![alt text][missing]\n\n[link text][missing]\n', '![alt text][missing]\n\n[link text][missing]\n', 2],
  ['[x][]\n', '[x][]\n', 1],
  ['[*a* b][] and [*a*][m]\n', '[*a* b][] and [*a*][m]\n', 2],
  ['![a *b*][]\n', '![a b][]\n', 1],
  ['[t][MiSSing]{.c}\n', '[t][MiSSing]{.c}\n', 1],
  ['[x][ ] ![*a*][ ]\n', '[x][ ] ![a][ ]\n', 2],
  ['> [x][y] `c`\n', '> [x][y] `c`\n', 1],
  ['| [a][b] | `c` |\n', '| [a][b] | `c` |\n', 1],
  ['t[^n]\n\n[^n]: [q][r]\n', 't[^n]\n\n[^n]: [q][r]\n', 1],
  ['[t][toString] ![a][constructor]\n', '[t][toString] ![a][constructor]\n', 2],
]

describe('carve-js#5909: Djot import keeps an unresolved reference link or image', () => {
  it.each(cases)('imports %j as 0.1 did', (input, expected, losses) => {
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(expected)
    expect(result.diagnostics).toHaveLength(losses)
    expect(result.diagnostics.every(entry => entry.code === 'structure-unspellable')).toBe(true)
  })

  it('leaves a resolved reference as it was', () => {
    expect(importDocument('[x][y] [z][]\n\n[y]: /u\n', { from: 'djot' }).source).toBe('[x](/u) [z][]\n')
  })
})
