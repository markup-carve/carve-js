// carve#6852: an event scan can settle the source-backed paragraph before expensive repair rounds.
import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const unit = '[a *[a][]*[x]: /u\n'

describe('C2-I-118, C2-W-088: depth-capped reference paragraph', () => {
  it('keeps the authored spelling with constant repair parses when the bare spelling has lost a pair', () => {
    for (const copies of [300, 683, 1820]) {
      const source = unit.repeat(copies)
      const { tree: document, layout } = parseWithLayout(source)
      const { output, stats } = writeTreeWithStats(document, { layout }, 'plan')
      const repaired = writeTreeWithStats(document, { layout }, 'repair').output
      expect(output.source, `${copies} copies`).toBe(source)
      expect(output, `${copies} copies versus ordered rounds`).toEqual(repaired)
      expect(stats.parses, `${copies} copies`).toBeLessThan(40)
      expect(stats.work[0]?.[1], `${copies} copies charged`).toBeGreaterThan(0)
    }
  })

  it('still uses the ordered rounds where the event sequence has every intended pair', () => {
    for (const copies of [125, 910]) {
      const source = unit.repeat(copies)
      const { tree: document, layout } = parseWithLayout(source)
      const { output, stats } = writeTreeWithStats(document, { layout }, 'plan')
      expect(output.source, `${copies} copies`).not.toBe(source)
      expect(stats.repaired, `${copies} copies`).toBe(1)
    }
  })

  it('keeps the ordered spelling when leading source bytes do not belong to the paragraph', () => {
    for (const prefix of ['\n', '  ', '\uFEFF']) {
      const source = prefix + unit.repeat(300)
      const { tree: document, layout } = parseWithLayout(source)
      const planned = writeTreeWithStats(document, { layout }, 'plan').output
      const repaired = writeTreeWithStats(document, { layout }, 'repair').output
      expect(planned, JSON.stringify(prefix)).toEqual(repaired)
    }
  })
})
