import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'

it('ends an incomplete fence title before the line feed even with a NUL (#6622)', () => {
  const { diagnostics } = parseWithDiagnostics('::: note "a\0b\\\nnext"\ny\n:::\n')
  expect(diagnostics).toMatchObject([
    { code: 'fence-title-syntax', range: { startOffset: 9, endOffset: 14 } },
  ])
})

it('counts original bytes before and inside consecutive parse findings (C2-B-218)', () => {
  const src = '\0�😀\n\n```js bad\0\0\r\nx\r\n```\r\n\n::: note{.x}\ny\n:::\n\n{table=""}\n```csv\na,"b\n```'
  const { diagnostics } = parseWithDiagnostics(src)
  expect(diagnostics).toMatchObject([
    { code: 'fence-title-syntax', range: { startOffset: 16, endOffset: 21 } },
    { code: 'fence-opener-fallback', range: { startOffset: 40, endOffset: 44 } },
    { code: 'delimited-table-malformed', range: { startOffset: 72, endOffset: 73 } },
  ])
})
