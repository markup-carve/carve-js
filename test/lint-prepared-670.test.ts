import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/api.ts'
import { lint, prepareLint } from '../public/index.ts'

it('exposes the parse record on a prepared lint handle', () => {
  for (const source of [
    '= Title\n\nSee [missing][].\n',
    '::: note\nUnclosed\n',
    '|= Name |= Value |\n| a | b |\n',
    '{aligns=left,x}\n|={>} A |= B |\n| a | b |\n',
  ]) {
    const prepared = prepareLint(source)
    const { document, diagnostics, suppressedDiagnostics } = prepared
    expect({ document, diagnostics, suppressedDiagnostics }).toEqual(parseWithDiagnostics(source))
    expect(lint(prepared)).toEqual(lint(source))
  }
})
