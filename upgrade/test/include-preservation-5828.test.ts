// Port of 0.1.18 AnIncludeDirectiveSpellsItsSlotsWithoutWhitespaceTest and ARegionMarkerLineInATableIncludeIsNoRecordTest.
import { describe, expect, it } from 'vitest'
import { render } from '../../src/api.ts'
import { upgrade } from '../src/upgrade.ts'

describe('valid includes remain active during upgrade (carve-js#5828)', () => {
  it.each([
    '{{ c.crv #Alpha@shift:1 }}',
    '{{ "c.crv"#Alpha }}',
    '{table}\n{{ d.csv @code:csv }}',
  ])('keeps %j intact and marks the no-resolver review', (source) => {
    const result = upgrade(source)
    expect(result.output).toBe(source)
    expect(result.check).toBe('explained')
    expect(result.records.map(record => record.entry)).toContain('U-011')
  })

  it('keeps the adjacent heading and shift slots live under a resolver', () => {
    const source = '{{ c.crv #Alpha@shift:1 }}'
    const includes = { resolver: () => ({ id: 'c.crv', text: '{#Alpha}\n= Alpha\n\nalpha text\n' }) }
    expect(render(upgrade(source).output, { includes })).toBe(render(source, { includes }))
    expect(render(source, { includes })).toContain('<h2>Alpha</h2>')
  })

  it('explains a preserved include beside ordinary content', () => {
    const source = 'Text\n\n{{ c.crv #Alpha@shift:1 }}'
    const result = upgrade(source)
    expect(result.output).toBe(source)
    expect(result.check).toBe('explained')
  })
})
