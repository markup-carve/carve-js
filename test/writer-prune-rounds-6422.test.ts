// carve#6422: Stage B keeps its verified escapes, and a group with many lines takes a bounded number of parses.
import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, parse, treesEqual } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

function parses(source: string): number {
  const parsed = parseWithLayout(source)
  return writeTreeWithStats(parsed.document, { layout: parsed.layout }, 'plan', false, undefined, source).stats.parses
}

const SHAPES: readonly [string, string, string][] = [
  ['list lines with a heading', '* * * {\\{#i}\n* * * # h\n', '* * * {\\{#i}\n* * * = h\n'],
  ['paragraph lines with a brace attribute', '{\\{#i} a\n', '{{#i\\} a\n'],
  ['paragraph lines whose escapes are kept and taken out', '+ ^\\[^]\n+ x \\[^]\n+ {\\{*a*}\n', '+ ^\\[^]\n+ x \\[^]\n+ {\\{*a*}\n'],
]

describe('escape prune in rounds (carve#6422)', () => {
  for (const [name, line, written] of SHAPES) {
    it(`writes ${name} as before`, () => {
      const source = line.repeat(200)
      const output = format(source)
      expect(output).toBe(written.repeat(200))
      expect(treesEqual(parse(output), parse(source))).toBe(true)
      expect(format(output)).toBe(output)
    })

    it(`parses ${name} a bounded number of times`, () => {
      const small = parses(line.repeat(50))
      const large = parses(line.repeat(400))
      expect(large).toBeLessThanOrEqual(small + 4)
    })
  }
})
