import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'

it('drops positions across a wide document with an unmatched extension enabled', () => {
  const count = 140_000
  const result = parseWithDiagnostics('x\n\n'.repeat(count), { positions: false, extensions: [detailsExtension] })

  expect(result.document.children).toHaveLength(count)
  expect(result.document.children[0]?.pos).toBeUndefined()
  expect(result.document.children[count - 1]?.pos).toBeUndefined()
  expect(result.diagnostics).toEqual([])
})
