import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

// C2-W-003, C2-W-059: an authored fallback keeps the canonical space inside a multiline comment.
it.each([
  '> > {%\n%}`\n> >`=\\`\\`}\\`}',
  '> {%\n%}`\n> `=\\`\\`}\\`}',
  '{%\n%}`\n`=\\`\\`}\\`}',
  '. \\`{%\n%}\\`\\`}`',
])('formats a repaired multiline comment twice to the same bytes', (source) => {
  for (const normalize of [false, true]) {
    const first = formatWithDiagnostics(source, { normalize })
    const second = formatWithDiagnostics(first.source, { normalize })
    expect(first.diagnostics).toEqual([])
    expect(second.diagnostics).toEqual([])
    expect(second.source).toBe(first.source)
  }
})
