import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'

describe('U-450 beside a quote', () => {
  it.each([
    ['a =>=" b\n', 'a =≥" b\n'],
    ['The "<=>" operator.\n', 'The "⇔" operator.\n'],
    ['The \u2018<=>\u2019 operator.\n', 'The \u2018⇔\u2019 operator.\n'],
    ['He said \u201ca =>=\u201d b.\n', 'He said \u201ca =≥\u201d b.\n'],
    ["The '<=>' operator.\n", "The '⇔' operator.\n"],
  ])('upgrades %j', (source, output) => {
    const result = upgrade(source)
    expect([result.output, result.check]).toEqual([output, 'pass'])
  })
})
