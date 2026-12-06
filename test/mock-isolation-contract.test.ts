import { expect, it, vi } from 'vitest'
import { buildSource } from '../src/ast-blocks.ts'

it('keeps file-level writer mocks out of unrelated test files', () => {
  expect(vi.isMockFunction(buildSource)).toBe(false)
})
