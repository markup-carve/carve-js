import { describe, expect, it, vi } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import * as blocks from '../src/ast-blocks.ts'

vi.mock('../src/ast-blocks.ts', async (original) => {
  const actual = await original<typeof blocks>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})

const repro = (lines: number): string => `${'['.repeat(400)}${'[a *[a][]*[x]: /u\n'.repeat(lines)}`

function imported(lines: number): { source: string, codes: string[], parses: number } {
  const spy = vi.mocked(blocks.buildSource)
  spy.mockClear()
  const result = importDocument(repro(lines), { from: 'markdown' })
  return { source: result.source, codes: result.diagnostics.map((entry) => entry.code), parses: spy.mock.calls.length }
}

// C2-W-088, C2-W-133 (carve#7184): each line asks for two escapes, its `[` and the `/` of `/u`, one per round. The
// rounds of that repeating chain go in batches that a real round confirms.
describe('C2-W-088: a chain of escapes repeating line by line takes a batch per round (carve#7184)', () => {
  it.each([60, 200])('%i lines read back after the C2-I-118 bracket-run rescue', (lines) => {
    const out = imported(lines)
    expect(out.codes).toEqual([])
    const written = out.source.split('\n')
    const tail = '\\[a /\\[a]\\[]/\\[x]: \\/u'
    expect(written[0]!.endsWith(tail)).toBe(true)
    const run = written[0]!.slice(0, -tail.length)
    expect(run.replaceAll('\\[', '[')).toBe('['.repeat(400))
    expect(run.match(/\\\[/gu)).toHaveLength(203)
    expect(written.slice(1, -1)).toEqual(Array<string>(lines - 1).fill(tail))
  })

  it('the parses do not grow with the number of lines', () => {
    const short = imported(60).parses
    const long = imported(200).parses
    // One round per escape made about 280 more parses for the 140 lines between them.
    expect(long - short).toBeLessThan(40)
  })
})
