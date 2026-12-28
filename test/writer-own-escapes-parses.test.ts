import { afterEach, expect, it, vi } from 'vitest'
import { parse, writeWithDiagnostics } from '../public/index.ts'
import type { Block } from '../src/ast.ts'
import { parseRepaired } from '../src/write-readback.ts'

vi.mock('../src/write-readback.ts', async (load) => {
  const actual = await load<typeof import('../src/write-readback.ts')>()
  return { ...actual, parseRepaired: vi.fn(actual.parseRepaired) }
})

afterEach(() => { vi.mocked(parseRepaired).mockClear() })

const quoteOf = (block: Block): ReturnType<typeof parse> =>
  ({ ...parse(''), children: [{ type: 'block_quote', children: [block, { type: 'paragraph', children: [{ type: 'soft_break' }] }] }] })

it.each<[string, Block]>([
  ['paragraph', { type: 'paragraph', children: [{ type: 'text', value: 'p\n\nq' }] }],
  ['heading', { type: 'heading', level: 2, children: [{ type: 'text', value: 'p\n\nq' }] }],
])('parses no lines again that the escapes of a %s with a blank line leave as they are', (_, block) => {
  const { diagnostics } = writeWithDiagnostics(quoteOf(block))
  expect(diagnostics.map(({ path }) => path)).toContain('/children/0/children/0/children/0/value')
  expect(parseRepaired).toHaveBeenCalledTimes(2)
})
