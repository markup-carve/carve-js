import { expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

const bracketGroups = [
  '^[ [^[b][[^b]\\[]]',
  '^[^[^[b][^b][[^b]\\[]]',
  '^[\\[^[a\\^[b][[b]\\]]',
  '^[[[^[b][^b][[^b]]\\[]]',
  '^[^[[\\^b][[b]\\]]',
  '^[^[[\\^ b][[b]\\]]',
  '^\\[ ] ^[x [^[b]\\]][]]',
  '^[a \\] ^[ \\] [^a[b]][] ^[n [^[b]\\]][]\\]',
]

it.each(bracketGroups)('Stage B writes %j with no readback loss and reaches a fixed point', (source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it('keeps CC-2165 signed-off bytes when bulk brackets expose link closers', () => {
  expect(format('^[/\\`[`[/[^]]][<]')).toBe('^\\[\\/\\`[\\`\\[\\/\\[^\\]\\]][<]\n')
})

it('writes CC-2627 with the nonopening mention sigil bare', () => {
  const tree = parse('\\{{ src/server.js\\@region:start \\@code:js }}')
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(written.source).toBe('\\{{ src/server.js@region:start \\@code:js }}\n')
  expect(treesEqual(parse(written.source), tree)).toBe(true)
})

it('uses the C2-W-069 braced form when a missing emphasis cannot open bare', () => {
  const tree = parse('\\/a/b`/{a/')
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})
