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
