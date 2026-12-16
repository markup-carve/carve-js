import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/index.ts'

it('ranges the denied list token independently of the link URL (carve#8274)', () => {
  for (const source of ['[a](u){ping="ftp:x"}', '[ftp:x](u){ping="https:ftp:x ftp:x"}', '![é](u){srcset="v,ftp:x 2x"}']) {
    const startOffset = Buffer.byteLength(source.slice(0, source.lastIndexOf('ftp:x')))
    const result = renderWithDiagnostics(source, { urlPolicy: { allow: ['https'] } })
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'destination-denied', range: { startOffset, endOffset: startOffset + 5 },
    }))
  }
})

it('uses the winning authored spelling after merging or unescaping attributes', () => {
  for (const source of [
    '[a ping=ftp:x](u){ping="ftp:x"}', '[a](u){ping=ftp:xx ping=ftp:x}',
    '[a](u){ping="https:a\\( ftp:x"}', '[a][r]\n\n[r]: u {ping="ftp:x"}',
    '[r]: u {ping=ftp:x}\n\n![a][r]', '[a](u){ping="ftp:x\\(y\\)"}',
  ]) {
    const startOffset = source.lastIndexOf('ftp:x')
    const endOffset = startOffset + (source.includes('ftp:x\\(') ? 10 : 5)
    const result = renderWithDiagnostics(source, { urlPolicy: { allow: ['https'] } })
    expect(result.diagnostics.find(d => d.code === 'destination-denied')?.range, source).toEqual({ startOffset, endOffset })
  }
})
