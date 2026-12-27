import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/upgrade.ts'

const NBSP = '\u00a0'

describe('carve-js#6972: two rules that write the same text at the same place agree', () => {
  it.each([
    ['in a reference', `*${NBSP}*\n\n[a:'b][]\n\n[a:'b]: /url\n`, `{*${NBSP}*}\n\n[a:\u2019b][a:'b]\n\n[a:'b]: /url\n`],
    ['in the last attempt', `a. *${NBSP}* 'abc\n`, `a\\. {*${NBSP}*} \u2019abc\n`],
  ])('%s', (_name, input, output) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
    expect(result.records.map(({ entry }) => entry)).toContain('U-071')
    expect(result.records.map(({ entry }) => entry)).not.toContain('upgrade-conflict')
  })
})
