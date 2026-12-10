import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const brackets = (count: number): string => '['.repeat(count)

// carve#8047: after the inline depth cap, each ordinary kind rescue round exposes one more bracket.
it('takes a split capped bracket run in a few read-back parses', () => {
  const input = `${brackets(300)} ${brackets(300)}[a](x)`
  const imported = importDocument(input, { from: 'gfm' })
  const written = writeTreeWithStats(imported.tree, undefined)
  expect(written.stats.parses).toBeLessThan(40)
  expect(written.output.source).toBe(imported.source)
  expect(written.output.diagnostics).toEqual([])
  expect(imported.source).toContain('\\[[a](x)')
})

it('writes the fuzz-sized bracket runs without a repair refusal', () => {
  const input = `${brackets(12000)}\n${brackets(12000)}[a](x)`
  const imported = importDocument(input, { from: 'gfm' })
  expect(imported.diagnostics.map(({ code }) => code)).not.toContain('writer-refused')
  expect(imported.source).toContain('\\[[a](x)')
})
