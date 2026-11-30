// carve-js#5716: the writer's reference walk spread a paragraph's children onto the stack.
import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('C2-W-010: a paragraph of about 140,000 inline children formats back to itself', () => {
  const paragraph = 'a *b* '.repeat(70_000)
  expect(format(paragraph)).toBe(`${paragraph.trimEnd()}\n`)
}, 120_000)
