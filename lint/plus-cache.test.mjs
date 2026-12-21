import { expect, it } from 'vitest'
import { formatWithDiagnostics, lint } from '../src/index.ts'

it('keeps an empty plus scan independent of the next pooled parse (#6687)', () => {
  for (const source of ['>\n +', 'x + y', '- a\n  +']) {
    const first = lint(source)
    expect(first).toEqual([])
    formatWithDiagnostics('>\n+')
    expect(lint(source)).toEqual(first)
  }
})
