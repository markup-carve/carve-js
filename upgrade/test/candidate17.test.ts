import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { upgrade } from '../src/upgrade.ts'

const rows = (JSON.parse(readFileSync(new URL('../../data/upgrade-map.json', import.meta.url), 'utf8')) as {
  source: { id: string, from: string, to: string }[]
}).source.filter(row => ['U-423', 'U-424', 'U-425', 'U-449'].includes(row.id))

describe('candidate 17 host extension respellings', () => {
  for (const row of rows) {
    it(`${row.id}: rewrites only with the registered old host and verifies HTML`, () => {
      const host = ['U-425', 'U-449'].includes(row.id) ? 'samp' : 'wikilinks'
      expect(upgrade(row.from).output).toBe(row.from)
      const result = upgrade(row.from, [host])
      expect(result.output).toBe(row.to)
      expect(result.check).toBe('explained')
      expect(result.records.some(record => record.entry === row.id)).toBe(true)
    })
  }
  it('rewrites several old host forms in one document', () => {
    const result = upgrade('See [[Main Page|home]] and :samp[ls -l].\n', ['wikilinks', 'samp'])
    expect(result.output).toBe('See :wiki[Main Page|home] and [ls -l]{samp}.\n')
    expect(result.check).toBe('explained')
  })

  it('U-449 rewrites every former host name and leaves attached attributes', () => {
    const source = ':abbr[HTML]{title="x"} :time[noon] :kbd[Tab] :var[n] :cite[work] :dfn[word]\n'
    const result = upgrade(source, ['samp'])
    expect(result.output).toBe('[HTML]{abbr}{title="x"} [noon]{time} [Tab]{kbd} [n]{var} [work]{cite} [word]{dfn}\n')
    expect(result.records.filter((record) => record.entry === 'U-449')).toHaveLength(6)
    expect(result.check).toBe('explained')
  })

  it('rewrites nested former names without dropping the inner form', () => {
    const cases: readonly (readonly [string, string])[] = [
      [':abbr[:kbd[Tab]]\n', '[[Tab]{kbd}]{abbr}\n'],
      [':samp[:kbd[x]]\n', '[[x]{kbd}]{samp}\n'],
      [':abbr[x :kbd[y] z]\n', '[x [y]{kbd} z]{abbr}\n'],
      [':abbr[:cite[ref]]\n', '[[ref]{cite}]{abbr}\n'],
      [':abbr[:kbd[^x]]\n', '[[\\^x]{kbd}]{abbr}\n'],
    ]
    for (const [source, expected] of cases) {
      const result = upgrade(source, ['samp'])
      expect(result.output, source).toBe(expected)
      expect(result.check, source).toBe('explained')
    }
  })

  it('U-449 escapes a leading caret in the span body', () => {
    const result = upgrade(':kbd[^x]\n', ['samp'])
    expect(result.output).toBe('[\\^x]{kbd}\n')
    expect(result.check).toBe('explained')
  })

  it('escapes a bare caret before a former semantic form', () => {
    for (const [source, expected] of [
      ['^:kbd[x]\n', '\\^[x]{kbd}\n'],
      ['\\^:kbd[x]\n', '\\^[x]{kbd}\n'],
      ['x^:kbd[x]\n', 'x\\^[x]{kbd}\n'],
    ] as const) {
      const result = upgrade(source, ['samp'])
      expect(result.output).toBe(expected)
      expect(result.check).toBe('explained')
    }
  })

  it('escapes a caret once when another semantic form starts the body', () => {
    for (const [source, expected] of [
      [':kbd[^:abbr[x]]\n', '[\\^[x]{abbr}]{kbd}\n'],
      [':kbd[^:cite[x]]\n', '[\\^[x]{cite}]{kbd}\n'],
    ] as const) {
      const result = upgrade(source, ['samp'])
      expect(result.output).toBe(expected)
      expect(result.check).toBe('explained')
    }
  })

  it('keeps literal brackets next to a nested semantic form', () => {
    for (const [source, expected] of [
      [':kbd[[x]:abbr[y]]\n', '[\\[x\\][y]{abbr}]{kbd}\n'],
      [':kbd[foo[x]:abbr[y]]\n', '[foo\\[x\\][y]{abbr}]{kbd}\n'],
    ] as const) {
      const result = upgrade(source, ['samp'])
      expect(result.output).toBe(expected)
      expect(result.check).toBe('explained')
    }
  })

  it('keeps attached attributes whose names would otherwise become semantic keys', () => {
    for (const [source, expected] of [
      [':kbd[x]{abbr}\n', '[x]{kbd}{ABBR}\n'],
      [':kbd[x]{kbd="v"}\n', '[x]{kbd}{KBD="v"}\n'],
      [':kbd[x]{.foo}{abbr title="z"}\n', '[x]{kbd}{.foo}{ABBR title="z"}\n'],
      [':kbd[x]{title="abbr"}\n', '[x]{kbd}{title="abbr"}\n'],
      [':kbd[x]{cite="z"}\n', '[x]{kbd}{CITE="z"}\n'],
      [':kbd[x]{  }{abbr}\n', '[x]{kbd}{  }{ABBR}\n'],
    ] as const) {
      const result = upgrade(source, ['samp'])
      expect(result.output).toBe(expected)
      expect(result.check).toBe('explained')
    }
  })

  it('withholds a leading inline footnote and nested rewrites that depend on its old host', () => {
    for (const source of [':kbd[^[x]]\n', ':kbd[^[x] :abbr[y]]\n']) {
      const result = upgrade(source, ['samp'])
      expect(result.output).toBe(source)
      expect(result.check).toBe('mismatch')
    }
    const mixed = upgrade(':kbd[^[x]] :abbr[y]\n', ['samp'])
    expect(mixed.output).toBe(':kbd[^[x]] [y]{abbr}\n')
    expect(mixed.check).toBe('mismatch')
    expect(mixed.records.some(record => record.entry === 'U-449')).toBe(true)
    const shifted = upgrade('~x~ :kbd[^[x]]\n', ['samp'])
    expect(shifted.records.find(record => record.message.includes('leading inline footnote'))?.range).toBeUndefined()
    const several = upgrade('first\n:kbd[^[n]]\n:kbd[^[m]]\n', ['samp'])
    expect(several.records.filter(record => record.message.includes('leading inline footnote'))
      .map(record => record.line)).toEqual([2, 3])
  })
})
