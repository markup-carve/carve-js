// C2-W-161: a plus form below a paragraph with a braced comment over two lines is written without the plus.
import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it('takes the plus away behind a lazy line below a braced comment', () => {
  const list = '{*\n- (*\n\n'
  for (const [start, written] of [
    ['[^a]: *a \\----> {% b\n  c %}\n', '[^a]: *a \\----> {% b\n  c %}\n'],
    ['[^a]: *a {% b\n    c %}\n', '[^a]: *a {% b\n  c %}\n'],
    ['[^a]: *a \\----> b\n', '[^a]: *a \\----> b\n'],
  ] as const) {
    const source = `${written}${list}  - x\n`
    expect(formatWithDiagnostics(`${start}${list}  - +\nx\n`)).toMatchObject({ source, diagnostics: [] })
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
  }
})
