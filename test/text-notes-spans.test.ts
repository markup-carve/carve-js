import { expect, it } from 'vitest'
import { OffsetSpans } from '../src/text-notes.ts'

it('answers like a search through all spans, in whatever order they come and change', () => {
  let seed = 1
  const below = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit
  for (let round = 0; round < 2000; round++) {
    const spans = new OffsetSpans()
    const all = new Map<number, number>()
    for (let step = 0; step < 14; step++) {
      const start = below(20)
      const end = start + 1 + below(8)
      spans.add(start, end)
      all.set(start, end)
      const pos = below(30)
      expect(spans.covers(pos)).toBe([...all].some(([from, to]) => from < pos && pos < to))
      expect(spans.first).toBe(Math.min(...all.keys()))
    }
  }
})
