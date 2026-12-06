import { expect, it, vi } from 'vitest'
import * as blocks from '../src/ast-blocks.ts'
import { mockIsolationWorker } from './mock-isolation-worker.ts'

vi.mock('../src/ast-blocks.ts', async (original) => {
  const actual = await original<typeof blocks>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})

mockIsolationWorker.__carveMockIsolationProbe = true

it('marks a test file that installs a parser mock', () => {
  expect(vi.isMockFunction(blocks.buildSource)).toBe(true)
})
