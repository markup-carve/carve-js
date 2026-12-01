import { describe, expect, it, vi } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import * as blocks from '../src/ast-blocks.ts'

vi.mock('../src/ast-blocks.ts', async (original) => {
  const actual = await original<typeof blocks>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})

function imported(lines: number): { source: string, codes: string[], parses: number } {
  const spy = vi.mocked(blocks.buildSource)
  spy.mockClear()
  const result = importDocument('[a [a][][x]: /u\n'.repeat(lines), { from: 'djot' })
  return { source: result.source, codes: result.diagnostics.map((entry) => entry.code), parses: spy.mock.calls.length }
}

// C2-W-088, C2-W-133 (carve#7196): the two streams of escaped openers advance in opposite directions.
describe('C2-W-088: Djot reference lines take bounded readback parses (carve#7196)', () => {
  it.each([400, 800])('%i lines finish the repair in a bounded number of parses', (lines) => {
    const result = imported(lines)
    expect(result.parses).toBeLessThan(80)
    expect(result.source.split('\n')).toHaveLength(lines + 1)
    expect(result.codes).toEqual(Array(100).fill('structure-unspellable'))
  })
})
