import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/format.ts'
import { parse, treesEqual } from '../src/index.ts'

const line = '\\[^[\\`[`[[^]\\[]][]\\['
const last = '\\[^[\\`[`[[^]\\[]][]['

describe('writer probe bracket chains (carve#6852)', () => {
  it.each([390, 1560])('keeps the long collapsed reference at %i lines with the Stage B final bracket', (count) => {
    const source = `${line}\n`.repeat(count)
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(`${line}\n`.repeat(count - 1) + `${last}\n`)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), parse(source))).toBe(true)
    expect(formatWithDiagnostics(result.source).source).toBe(result.source)
  })
})
