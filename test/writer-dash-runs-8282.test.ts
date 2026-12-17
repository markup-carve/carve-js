import { expect, it } from 'vitest'
import { parse, writeWithDiagnostics } from '../src/index.ts'

it.each([
  'x --------------\\----',
  'x --------------\\---- ----\\--->',
  '> - x --------------\\----',
])('preserves literal hyphens between dash runs in a supplied tree for %s', (line) => {
  const source = line + '\n'
  const result = writeWithDiagnostics(parse(source))
  expect(result.diagnostics).toEqual([])
  expect(result.source).toBe(source)
})
