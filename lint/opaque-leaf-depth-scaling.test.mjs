import { describe, expect, it } from 'vitest'
import { lint } from './lint.ts'
import { describeGrowth, growth } from './scaling.mjs'

// Each code span, math span or autolink looked up every ancestor path to count the block quotes around it, so
// nested inline openers cost the square of their depth per leaf.
const PAIRS = [['$`', '`'], ['[', '](u)'], ['<', '>']]
const nested = (depth) => {
  let open = ''
  let close = ''
  for (let at = 0; at < depth; at++) {
    const [left, right] = PAIRS[at % PAIRS.length]
    open += left
    close = right + close
  }
  return `a ${open}x${close.slice(0, close.length >> 1)}\n`
}

describe('opaque inline leaves in linear time', () => {
  it('lints 8 times the nested openers in at most about 8 times the time', () => {
    const measured = growth(lint, [1156, 9248].map(nested), 24)
    expect(measured.ratio, describeGrowth(measured)).toBeLessThan(24)
  }, 120_000)

  it('still drops the quote marks inside a code span in a quote', () => {
    expect(lint('> `a\n> b`\n')).toEqual(lint('`a\nb`\n'))
  })
})
