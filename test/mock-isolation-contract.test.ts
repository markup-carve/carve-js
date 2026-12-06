import { expect, it, vi } from 'vitest'
import { buildSource } from '../src/ast-blocks.ts'

it('keeps file-level writer mocks out of unrelated test files', () => {
  expect(Reflect.get(globalThis, Symbol.for('carve.mock-isolation-probe'))).toBeUndefined()
  expect(vi.isMockFunction(buildSource)).toBe(false)
})
