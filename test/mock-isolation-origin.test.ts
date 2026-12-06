import { expect, it, vi } from 'vitest'
import * as blocks from '../src/ast-blocks.ts'

vi.mock('../src/ast-blocks.ts', async (original) => {
  const actual = await original<typeof blocks>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})

Reflect.set(globalThis, Symbol.for('carve.mock-isolation-probe'), true)

it('marks a test file that installs a parser mock', () => {
  expect(vi.isMockFunction(blocks.buildSource)).toBe(true)
})
