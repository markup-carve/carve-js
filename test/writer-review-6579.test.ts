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

it('writes a requested braced form before any closer escape', () => {
  const tree = parse('*[\\*\n}*}')
  const result = writeWithDiagnostics(tree)

  // carve#7900 (ruling B): the bare text carries the braced form before any repair, and reads back without one.
  expect(result.source).toBe('{*[*\n}*}}\n')
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), tree)).toBe(true)
})

it('keeps the bare form when escaping a reported opener repairs it', () => {
  const source = '/^\\[/}]'
  expect(format(source)).toBe(`${source}\n`)
})

it('writes the braced strong before the kinds, so its slash takes no escape', () => {
  // carve#7900 (ruling B): the braced form comes before the kinds, so no slash kind is reported.
  expect(format(' {*a*/*} b*/\n')).toBe('{*a*/*} b*/\n')
})
