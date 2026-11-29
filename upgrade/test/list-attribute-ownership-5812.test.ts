// Port of 0.1.17 test/a-band-marker-after-a-block-leaves-the-item.test.ts.
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/index.ts'

describe('0.1 list-boundary attribute ownership (carve-js#5812)', () => {
  it('drops an orphan attribute before a sibling item', () => {
    const result = upgrade('- t\n  {.k}\n - b\n')
    expect(result.output).toBe('- t\n- b\n')
    expect(result.check).toBe('pass')
    expect(result.records.map(row => row.entry)).toContain('U-197')
  })

  it('moves an attribute out of the list when it belongs to a following fence', () => {
    const result = upgrade('1. - para\n  {#x}\n```\n')
    expect(result.output).toBe('1. - para\n\n{#x}\n```\n')
    expect(result.check).toBe('pass')
    expect(result.records.map(row => row.entry)).toContain('U-197')
  })
})
