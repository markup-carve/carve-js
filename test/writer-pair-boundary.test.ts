import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('recognizes content delimiters that can open after an inline node (carve#8404)', () => {
  for (const mark of ['*', '/']) {
    for (const atom of ['`a`', mark === '*' ? '/a/' : '*a*']) {
      expect(format(mark + atom + '\\' + mark + 'x' + mark)).toBe('{' + mark + atom + mark + 'x' + mark + '}\n')
    }
  }
})
