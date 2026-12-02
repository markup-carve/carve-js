import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('preserves the authored full reference suffix when Djot adds a brace to its parsed key (carve#7326)', () => {
  const result = importDocument('# a\n\n[{=a=}][{=a=}]', { from: 'djot' })
  expect(result.source).toBe('= a\n\n\\[{=a=}]\\[\\{\\=a=}]\n')
  expect(result.diagnostics.map(item => item.code)).toEqual(['structure-unspellable'])
  expect(render(result.source)).toContain('[<mark>a</mark>][{=a=}]')
})

it('resolves a brace-formatted full reference by its authored key', () => {
  const result = importDocument('# a\n\n[{=a=}][{=a=}]\n\n[{=a=}]: /u', { from: 'djot' })
  expect(result.source).toBe('= a\n\n[{=a=}](/u)\n')
  expect(result.diagnostics).toEqual([])
})

it('keeps a brace run after plain text in an unresolved full key', () => {
  const result = importDocument('# a\n\n[x{=a=}][x{=a=}]', { from: 'djot' })
  expect(result.source).toBe('= a\n\n[x{=a=}][x{=a=}]\n')
})
