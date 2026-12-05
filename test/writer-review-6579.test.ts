import { expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

it.each([
  '^`x`[\\][\\^]()',
  '\\`\\``x`',
])('preserves a parsed tree across interrupted note and glued backtick scans: %j', (input) => {
  const tree = parse(input)
  const result = writeWithDiagnostics(tree)

  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it.each(['``!`a`', '``$`a`', '``$$`a`'])('keeps bare text backticks before a sigil-prefixed span: %j', (input) => {
  const tree = parse(input)
  const result = writeWithDiagnostics(tree)

  expect(result.source).toBe(`${input}\n`)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it('keeps a requested braced form alongside an inner closer escape', () => {
  const tree = parse('*[\\*\n}*}')
  const result = writeWithDiagnostics(tree)

  expect(result.source).toBe('{*[*\n\\}*}\\}\n')
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it('keeps the bare form when escaping a reported opener repairs it', () => {
  const source = '/^\\[/}]'
  expect(format(source)).toBe(`${source}\n`)
})

it('keeps a reported slash escape beside a repaired strong form', () => {
  expect(format(' {*a*/*} b*/\n')).toBe('{*a*\\/*} b*/\n')
})
