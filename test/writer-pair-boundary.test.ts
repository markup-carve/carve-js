import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('recognizes content delimiters that can open after an inline node (carve#8404)', () => {
  for (const mark of ['*', '/']) {
    for (const atom of ['`a`', mark === '*' ? '/a/' : '*a*']) {
      expect(format(mark + atom + '\\' + mark + 'x' + mark)).toBe('{' + mark + atom + mark + 'x' + mark + '}\n')
    }
  }
})

it('treats a delimiter followed by a joining character as text after code', () => {
  for (const mark of ['*', '/']) {
    for (const join of ['\u0301', '\uFE0F', '\u200D']) {
      const prefix = mark + '`a`'
      const tail = mark + join + 'x' + mark
      expect(format(prefix + '\\' + tail)).toBe(prefix + tail + '\n')
    }
  }
})
