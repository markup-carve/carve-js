import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'

it('keeps source-backed extension claims when byte input contains malformed UTF-8', () => {
  const body = '``^[/`"`[^\\\\/ \n`]^[[^*]\\`/=[^`[]]'
  const source = `::: details\n${body}\n:::\n\nX`
  const text = parseWithDiagnostics(source, { extensions: [detailsExtension] })
  const bytes = parseWithDiagnostics(new Uint8Array([...new TextEncoder().encode(source), 0xff]),
    { extensions: [detailsExtension] })

  expect(text.document.children[0]?.type).toBe('block_extension')
  expect(bytes.document.children[0]?.type).toBe('block_extension')
  expect(bytes.diagnostics.some((entry) => entry.code === 'extension-transform-failed')).toBe(false)
})
