import { expect, it, vi } from 'vitest'
import { buildSource } from '../src/ast-blocks.ts'
import { mockIsolationWorker } from './mock-isolation-worker.ts'

it('keeps file-level writer mocks out of unrelated test files', () => {
  expect(mockIsolationWorker.__carveMockIsolationProbe).toBeUndefined()
  expect(vi.isMockFunction(buildSource)).toBe(false)
})
