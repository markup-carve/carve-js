// A call spreads its arguments onto the stack, so the repair rounds must not spread a list of inline nodes.
import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it.each([
  ['a sign', 'x +-\\+ '],
  ['an attribute block', 'x \\{a=+-\\-} '],
])('formats a paragraph of 160,000 inline nodes behind %s that needs a repair', (_name, start) => {
  const source = `${start}${'a -- '.repeat(80_000)}b\n`
  expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
}, 30_000)
