import { describe, expect, it } from 'vitest'
import { lint } from './lint.ts'
import { describeGrowth, growth } from './scaling.mjs'

// The glued attribute run of an inline node was searched from every brace inside the node, so nested spans
// with braced quotes cost a scan to the node's end per brace and per node.
const nested = (depth, closed) => `a ${'[{"{'.repeat(depth)}[{x${']{.c}"'.repeat(closed)}`

describe('inline attribute runs in linear time', () => {
  for (const [name, ratio] of [['nested spans closed to a quarter', 0.27], ['nested spans closed', 1]]) {
    it(`lints 16 times the ${name} in at most about 16 times the time`, () => {
      const measured = growth(lint, [4000, 64000].map((depth) => nested(depth, Math.round(depth * ratio))), 48)
      expect(measured.ratio, describeGrowth(measured)).toBeLessThan(48)
    }, 120_000)
  }

  it('keeps the attribute records of nested spans', () => {
    expect(lint('[[x]{#a}]{#a}\n').map((entry) => `${entry.code}@${entry.range.startOffset}`)).toEqual(['duplicate-id@5'])
  })
})
