import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it('protects note text around links when a reference absorbs their brackets (carve#8406)', () => {
  for (const link of ['[]()', '[](path)']) {
    expect(formatWithDiagnostics('^[[' + link + ']\\[]')).toEqual({
      source: '^[\\[' + link + '\\]\\[]\n', diagnostics: [],
    })
  }
})
