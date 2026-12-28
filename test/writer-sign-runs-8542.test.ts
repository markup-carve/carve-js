import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const alt = '/children/0/children/0/alt'

describe('a sign that joins the text around it (carve#8542)', () => {
  it.each([
    ['<----\\---', '<----\\---\n', []],
    ['\\----\\>\n![x\r\r\ny](u)', '\\----\\>\n![x\r\ny](u)\n', ['/children/0/children/4/alt']],
    ['![x\r\r\ny](u)\\---->x\r', '![x\r\ny](u)\\---->x\r\n', [alt, '/children/0/children/3/value']],
    // A sign that no text joins takes no backslash beside the same loss.
    ['![x\r\r\ny](u)--> =', '![x\r\ny](u)--> =\n', [alt]],
  ])('keeps the sign of %j', (source, expected, paths) => {
    for (const result of [writeWithDiagnostics(parse(source)), formatWithDiagnostics(source)]) {
      expect(result.source).toEqual(writtenAs(expected))
      expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual(paths.map((path) => ['field-unspellable', path]))
    }
  })
})
