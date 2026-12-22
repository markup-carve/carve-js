import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it('keeps the dash in a typed opener when a trailing CR joins the final LF (carve#8398)', () => {
  expect(formatWithDiagnostics('---x\r')).toMatchObject({
    source: ' ---x\r\n',
    diagnostics: [{ code: 'field-unspellable', path: '/children/0/children/1/value', range: { startOffset: 3, endOffset: 5 } }],
  })
})
