import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

/** C2-X-078: `header-rows`, `header-cols` and `footer-rows` take a decimal integer above 0 and at most the rows there are. */
const run = (keys: string, rows: number, mark: (row: number) => string): { lines: string[], codes: Map<string, number> } => {
  const items = Array.from({ length: rows }, (_, row) => `- - ${mark(row)}\n`).join('')
  const { output, diagnostics, suppressedDiagnostics } = toMarkdown(parse(`{${keys}}\n::: list-table\n${items}:::\n`), { maxLosses: 100_000 })
  expect(suppressedDiagnostics).toBe(0)
  const codes = new Map<string, number>()
  for (const { code } of diagnostics) codes.set(code, (codes.get(code) ?? 0) + 1)
  return { lines: output.trimEnd().split('\n'), codes }
}

describe('counts above 10,000 of a list table in the Markdown export', () => {
  it('reports every header row below the first one', () => {
    expect(run('header-rows=10003', 10_003, () => 'a').codes.get('table-header-row-demoted')).toBe(10_002)
  })

  it('joins a span mark in the head behind row 10,000', () => {
    const { lines, codes } = run('header-rows=10002', 10_002, (row) => row === 10_000 ? '^' : 'a')
    expect(lines.filter((line) => line.includes('^'))).toEqual([])
    expect(codes.get('table-span-flattened')).toBe(1)
  })

  it('starts a foot of 10,001 rows at its first row', () => {
    const { lines, codes } = run('footer-rows=10001', 10_002, (row) => row === 1 ? '^' : 'a')
    expect(lines.filter((line) => line.includes('^'))).toHaveLength(1)
    expect(codes.get('table-span-flattened')).toBeUndefined()
  })

  it('does not count the zeros in front of a count', () => {
    expect(run('header-rows=0000000002', 3, () => 'a').codes.get('table-header-row-demoted')).toBe(1)
    expect(run('header-rows=0000000000', 3, () => 'a').codes).toEqual(run('header-rows=0', 3, () => 'a').codes)
  })

  it('takes a count no number holds as every row there is', () => {
    expect(run(`header-rows=${'9'.repeat(400)}`, 3, () => 'a').codes.get('table-header-row-demoted')).toBe(2)
  })
})
