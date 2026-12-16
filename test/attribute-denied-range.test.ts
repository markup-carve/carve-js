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
