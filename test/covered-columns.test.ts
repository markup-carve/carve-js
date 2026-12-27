import { expect, it } from 'vitest'
import { CoveredColumns } from '../src/covered-columns.ts'

/** Numbers below `limit` from a fixed seed. */
function numbers(seed: number): (limit: number) => number {
  let state = seed
  return (limit) => {
    state = (state * 1103515245 + 12345) % 2 ** 31
    return Math.floor(state / 2 ** 16) % limit
  }
}

it('finds the column that one entry per column finds', () => {
  const next = numbers(6978)
  for (let round = 0; round < 300; round++) {
    const covered = new CoveredColumns()
    const last: number[] = []
    for (let row = 0; row < 12; row++) {
      for (let ranges = next(5); ranges > 0; ranges--) {
        const from = next(40)
        const to = from + next(9)
        const lastRow = row + next(6)
        covered.cover(from, to, lastRow)
        for (let column = from; column < to; column++) last[column] = Math.max(last[column] ?? -1, lastRow)
      }
      const columns = Array.from({ length: 60 }, (_, column) => column)
      expect(columns.map((column) => covered.firstFree(column, row))).toEqual(columns.map((column) => {
        let free = column
        while ((last[free] ?? -1) >= row) free++
        return free
      }))
    }
  }
})

it('holds ranges up to the largest safe integer', () => {
  const covered = new CoveredColumns()
  covered.cover(1, Number.MAX_SAFE_INTEGER, 3)
  covered.cover(0, 1, 2)
  expect(covered.firstFree(0, 2)).toBe(Number.MAX_SAFE_INTEGER)
  expect(covered.firstFree(0, 3)).toBe(0)
  expect(covered.firstFree(1, 3)).toBe(Number.MAX_SAFE_INTEGER)
  expect(covered.firstFree(1, 4)).toBe(1)
})
