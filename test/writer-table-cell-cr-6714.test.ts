import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('carve#6714: a CR at the end of a pipe cell is inside the row line', () => {
  it('writes the ticket input without a false field loss', () => {
    const input = '|b\r|\n'
    const result = writeWithDiagnostics(parse(input))
    expect(result.source).toBe('| b\r |\n')
    expect(result.diagnostics).toEqual([])
    expect(format(input)).toBe(result.source)
  })

  it.each([
    '|\r|\n',
    '| a |b\r|\n',
    '|= b\r |\n',
    '> | b\r |\n',
    '| b\rc |\n',
    '| /b\r/ |\n',
    '| *b\r* |\n',
    '| b\r^[n] |\n',
  ])('keeps a CR within a cell line: %j', (input) => {
    const original = parse(input)
    const result = writeWithDiagnostics(original)
    expect(result.diagnostics).toEqual([])
    expect(treesEqual(parse(result.source), original)).toBe(true)
  })
})
