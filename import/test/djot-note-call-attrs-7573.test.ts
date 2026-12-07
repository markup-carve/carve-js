import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps authored attributes when a Djot note key needs a Carve spelling', () => {
  const result = importDocument('n[^a %% b]{role=note}\n\n[^a %% b]: x\n', { from: 'djot' })
  expect(result.source).toBe('n[^1]{role=note}\n\n[^1]: x\n')
  expect(result.diagnostics).toEqual([])
})
