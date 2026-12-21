import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it('leaves a caret link bare inside a pending text note (carve#8405)', () => {
  for (const source of ['^[[^]()', '^[word [^](target)']) {
    expect(formatWithDiagnostics(source)).toEqual({ source: source + '\n', diagnostics: [] })
  }
})

it('protects the label again when a repair escapes the note opener', () => {
  for (const source of ['^\\[[^] [\\^]()', '^\\[[^] [\\^]{.c}']) {
    expect(formatWithDiagnostics(source)).toEqual({ source: source + '\n', diagnostics: [] })
  }
})
