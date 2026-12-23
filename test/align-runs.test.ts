import { expect, it } from 'vitest'
import { alignRuns } from '../src/align-runs.ts'

const codes = (value: string): number[] => [...value].map((char) => char.charCodeAt(0))

/** The length of the longest common subsequence, by the quadratic table. */
function common(a: string, b: string): number {
  let row = new Array<number>(b.length + 1).fill(0)
  for (const char of a) {
    const next = [0]
    for (let at = 0; at < b.length; at++) {
      next.push(char === b[at] ? (row[at] ?? 0) + 1 : Math.max(row[at + 1] ?? 0, next[at] ?? 0))
    }
    row = next
  }
  return row[b.length] ?? 0
}

it('aligns a longest common subsequence in order', () => {
  let seed = 7
  const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit
  const word = (): string => Array.from({ length: random(12) }, () => 'abc'.charAt(random(3))).join('')
  for (let round = 0; round < 500; round++) {
    const [a, b] = [word(), word()]
    const kept = [...alignRuns(codes(a), codes(b)) ?? []].map((target, at) => [at, target] as const).filter(([, target]) => target >= 0)
    expect(kept.every(([at, target]) => a[at] === b[target])).toBe(true)
    expect(kept.every(([, target], at) => target > (kept[at - 1]?.[1] ?? -1))).toBe(true)
    expect(kept.length, `${a} ${b}`).toBe(common(a, b))
  }
})

it('gives up past its bounds', () => {
  expect(alignRuns(codes('a'.repeat(2000)), codes('b'.repeat(2000)))).toBeNull()
})
