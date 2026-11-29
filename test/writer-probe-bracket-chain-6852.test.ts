import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/format.ts'

const line = '\\[^[\\`[`[[^]\\[]][]\\['

describe('writer probe bracket chains (carve#6852)', () => {
  it.each([390, 1560])('keeps the long collapsed reference at %i lines', (count) => {
    const source = `${line}\n`.repeat(count)
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })
})
