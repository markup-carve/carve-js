import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('keeps a content BOM below the initial blank when testing bare delimiters (carve#8394)', () => {
  for (const mark of ['*', '/']) {
    const source = '\n\ufeff' + mark + 'a' + mark + ':\n'
    expect(format(source)).toBe(source)
  }
})
