import { expect, it } from 'vitest'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'
import type { Inline } from '../src/ast.ts'

it('retains the first blank when a terminal carriage return still loses its field (carve#8398)', () => {
  for (const body of ['x', 'word']) {
    expect(formatWithDiagnostics(' ---\n---\n' + body + '\r')).toMatchObject({
      source: '\n---\n---\n' + body + '\r\n',
      diagnostics: [{ code: 'field-unspellable', path: '/children/0/children/4/value' }],
    })
  }
})

it('settles both surviving pairs on the first source format after small caps loss (carve#8417)', () => {
  const text = (value: string): Inline => ({ type: 'text', value })
  for (const type of ['highlight', 'strike'] as const) {
    const inner: Inline = { type: 'underline', children: [text('/'), { type: 'code', value: 'x' }] }
    const pair: Inline = { type, children: [text('/'), inner] }
    const caps: Inline = { type: 'small_caps', children: [text('a'), { type: 'underline', children: [text('a'), pair] }] }
    const result = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [caps] }] })
    const mark = type === 'highlight' ? '=' : '~'
    const source = 'a{_a{' + mark + '\\/{_\\/`x`_}' + mark + '}_}\n'
    expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0'])
    expect(formatWithDiagnostics(result.source)).toEqual({ source, diagnostics: [] })
    expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
  }
})
