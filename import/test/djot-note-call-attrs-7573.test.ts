import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps authored attributes when a Djot note key needs a Carve spelling', () => {
  const result = importDocument('n[^a %% b]{role=note}\n\n[^a %% b]: x\n', { from: 'djot' })
  expect(result.source).toBe('n[^1]{role=note}\n\n[^1]: x\n')
  expect(result.diagnostics).toEqual([])
})

it('does not assign image-alt note attributes to the next visible note call', () => {
  const result = importDocument('![x[^n]{role=inside}](u) [^n]{role=outside}\n\n[^n]: note\n', { from: 'djot' })
  expect(result.source).toBe('![x](u) [^n]{role=outside}\n\n[^n]: note\n')
  expect(result.diagnostics).toEqual([])
})

it('keeps table-cell and caption note-call attributes in their source order', () => {
  const input = '| a[^n]{role=cell} |\n^ c[^n]{role=cap}\n\n[^n]: x\n'
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(input)
  expect(result.diagnostics).toEqual([])
})
