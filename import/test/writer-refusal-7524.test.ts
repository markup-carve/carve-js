import { describe, expect, it } from 'vitest'
import { hasWriterRefusal, type ImportDiagnostic, type ImportResult, runImport } from '../src/kit.ts'

const entry = (code: ImportDiagnostic['code']): ImportDiagnostic =>
  ({ code, severity: 'warning', channel: 'render-loss', message: code, path: '/children/0' })

function result(...codes: ImportDiagnostic['code'][]): ImportResult {
  return { tree: { type: 'document', astVersion: '3.0', children: [] }, source: '', diagnostics: codes.map(entry) }
}

describe('C2-T-034 (carve#7524): only a writer-refused entry fails carve import', () => {
  it.each([
    [['field-unspellable'], false],
    [['structure-unspellable', 'field-unspellable'], false],
    [['writer-refused'], true],
    [['field-unspellable', 'writer-refused'], true],
  ] as const)('%j refuses: %s', (codes, refused) => {
    expect(hasWriterRefusal(runImport('html', {}, () => result(...codes)))).toBe(refused)
  })

  it('C2-T-025: an allowed writer-refused is no refusal', () => {
    expect(hasWriterRefusal(runImport('html', { allowLosses: ['writer-refused'] }, () => result('writer-refused')))).toBe(false)
  })

  it('C2-H-205: a writer-refused entry past the loss cap still refuses', () => {
    const capped = runImport('html', { maxLosses: 1 }, () => result('field-unspellable', 'writer-refused'))
    expect(capped.diagnostics.map((found) => found.code)).toEqual(['field-unspellable'])
    expect(hasWriterRefusal(capped)).toBe(true)
  })
})
