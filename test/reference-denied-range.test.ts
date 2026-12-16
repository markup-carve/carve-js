import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/index.ts'

it('ranges each denied reference at its first definition (carve#8272)', () => {
  for (const use of ['[a][r]', '![a][r]', '[file:x][r]']) {
    for (const source of [`${use}\n\n[r]: file:x`, `[r]: file:x\n\n${use}`, `[r]: file:x\n\n${use}\n\n[r]: file:y`]) {
      const startOffset = source.indexOf(']: file:x') + 3
      const denied = renderWithDiagnostics(source).diagnostics.find(d => d.code === 'destination-denied')
      expect(denied?.range).toEqual({ startOffset, endOffset: startOffset + 6 })
      expect(denied?.path).toMatch(/\/children\/\d+\/children\/0\/(href|src)$/u)
    }
  }
})
