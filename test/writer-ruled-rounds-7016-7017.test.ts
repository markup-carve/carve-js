import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const brace = '\\{a}\n{b} y\n'
const withLead = '^[\\] [^](u)\n\n' + brace
const unformed = '\\[^[\\` [`[[^]]\\]][]\\[\n'
const stageBUnformed = '\\[^[\\` [`[[^]]\\]][][\n'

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

  it.each([false, true])('takes the verified paragraph after the Stage B kind step, normalize=%s', (normalize) => {
    check(unformed, stageBUnformed, normalize)
  })

  it('writes the supplied tree when its Stage B candidate reads back', () => {
    const written = writeWithDiagnostics(parse(unformed))
    expect(written.diagnostics).toEqual([])
    expect(written.source).toBe(stageBUnformed)
  })
})
