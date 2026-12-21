import { expect, it } from 'vitest'
import { parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

it('stops masking inner label brackets when an earlier text note ends', () => {
  const tree = parse('^[\\][^[][^][]]', { positions: false })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source, { positions: false }), tree)).toBe(true)
})
