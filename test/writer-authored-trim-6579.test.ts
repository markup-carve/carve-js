import { expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

it.each([
  '[^a]: *a\n{*  \n- (*',
  '[^a]: *a  \n{*\n- (*',
  '[^a]: *a\r\n{*  \r\n- (*',
])('trims insignificant authored line-end spaces after Stage B fallback', (input) => {
  const result = formatWithDiagnostics(input)

  expect(result.source).toBe('[^a]: *a\n{*\n- (*\n')
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(input), parse(result.source))).toBe(true)
  expect(formatWithDiagnostics(result.source).source).toBe(result.source)
})

it.each([1, 2, 4])('uses canonical host spacing with %i spaces in an authored fallback', (spaces) => {
  const input = `[^a]:${' '.repeat(spaces)}*a\n{*\n- (*`
  const result = formatWithDiagnostics(input)

  expect(result.source).toBe('[^a]: *a\n{*\n- (*\n')
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(input), parse(result.source))).toBe(true)
})
