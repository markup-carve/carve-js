import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../public/index.ts'

it.each([
  ['[a](file:a\\)b)', 'file:a\\)b'],
  ['![a](file:a\\(b "caption")', 'file:a\\(b'],
  ['> [é](file:a\\\\b)', 'file:a\\\\b'],
  ['[a](file:(b))', 'file:(b)'],
  ['| [a](file:a\\|b) |', 'file:a\\|b'],
  ['[file:x](file:x)', 'file:x'],
  ['[a](file:a\\)b) file:a)b', 'file:a\\)b'],
])('points at the authored destination of %s', (source, raw) => {
  const startOffset = Buffer.byteLength(source.slice(0, source.indexOf('](') + 2))
  const endOffset = startOffset + Buffer.byteLength(raw)
  expect(renderWithDiagnostics(source).diagnostics).toMatchObject([
    { code: 'destination-denied', range: { startOffset, endOffset } },
  ])
})
