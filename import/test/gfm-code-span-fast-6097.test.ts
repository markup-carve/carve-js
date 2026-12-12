import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('imports safe punctuation in GFM code spans through the direct prose path', () => {
  const input = '### User\n\nalpha beta, see `fn_0()` and *note* this.\n'
  const direct = importDocument(input, { from: 'gfm' })
  const full = importDocument(input, { from: 'gfm', constructs: false })
  expect(direct.source).toBe('=== User\n\nalpha beta, see `fn_0()` and /note/ this.\n')
  expect(direct.source).toBe(full.source)
  expect(direct.tree.children).toEqual(full.tree.children)
})
