import { describe, expect, it } from 'vitest'
import { lint } from '../lint/lint.ts'

function line(unit: string, size: number): string {
  return `${unit.repeat(Math.ceil(size / unit.length)).slice(0, size)}\n`
}

function best(text: string): number {
  let fastest = Infinity
  for (let round = 0; round < 3; round++) {
    const started = performance.now()
    lint(text)
    fastest = Math.min(fastest, performance.now() - started)
  }
  return fastest
}

describe('inline-attribute-as-text masks a line once, not once per brace block', () => {
  it('stays linear on a long line of brace blocks', () => {
    for (const unit of ['*a*{} [b]{}{#x} [l](u){ } ', '[y]{#bad%} ']) {
      lint(line(unit, 4096))
      const small = best(line(unit, 8192))
      const big = best(line(unit, 65536))
      expect(big, `${JSON.stringify(unit)}: ${small.toFixed(1)} ms at 8 KiB, ${big.toFixed(1)} ms at 64 KiB`)
        .toBeLessThan(24 * Math.max(small, 1))
    }
  }, 120_000)
})
