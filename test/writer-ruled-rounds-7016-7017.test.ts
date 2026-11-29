import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const brace = '\\{a}\n{b} y\n'
const withLead = '^[\\] [^](u)\n\n' + brace
const unformed = '\\[^[\\` [`[[^]]\\]][]\\[\n'

function check(source: string, expected: string, normalize = false): void {
  const result = formatWithDiagnostics(source, { normalize })
  expect(result.diagnostics).toEqual([])
  expect(result.source).toBe(expected)
  expect(treesEqual(parse(result.source), parse(source))).toBe(true)
  expect(formatWithDiagnostics(result.source, { normalize }).source).toBe(expected)
}

describe('C2-W-088: reported line kinds and authored fallback', () => {
  it.each([false, true])('escapes every brace line of a reported line kind, normalize=%s', (normalize) => {
    check(brace, '\\{a}\n\\{b} y\n', normalize)
    check(withLead, '^[\\] [^](u)\n\n\\{a}\n\\{b} y\n', normalize)
  })

  it.each([false, true])('takes the authored paragraph after the kind rounds lose its link, normalize=%s', (normalize) => {
    check(unformed, unformed, normalize)
  })

  it('reports the remaining loss for a supplied tree without authored source', () => {
    expect(writeWithDiagnostics(parse(unformed)).diagnostics.map((entry) => entry.code)).toContain('structure-unspellable')
  })
})
