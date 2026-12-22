import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('checks verbatim labels at the actual paragraph position (carve#8397)', () => {
  expect(format(' ---\n[][\nx]')).toBe('\n---\n[][\nx]\n')
  expect(format(':::\n||\n---\n[][ x]\n:::')).toBe(':::\n| |\n\n---\n[][ x]\n:::\n')
})
