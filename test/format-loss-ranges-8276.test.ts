import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it.each([
  ['[k]: ', 'u\r'],
  ['{.x}\n[a\\]b]:   ', '猫\\)b\r'],
  ['*[ABC]: ', 'abcd\r'],
  ['text %% ', 'hi\r'],
  ['| %%', '\r'],
  ['{.x}\n```php\n', 'x\r'],
  ['```=html\n', 'hello\r'],
  ['%%%\n', 'hello\r'],
  ['> ```\r\n> ', 'x\r\n> y\r'],
])('locates the lost field after %j', (prefix, value) => {
  const source = prefix + value
  const range = { startOffset: Buffer.byteLength(prefix), endOffset: Buffer.byteLength(source) }
  for (const normalize of [false, true]) {
    const result = formatWithDiagnostics(source, { normalize })
    expect(result.diagnostics.at(-1)).toMatchObject({ code: 'field-unspellable', range })
  }
})

it.each(['[hi][k]\n\n[k]: u\r', '[k]: u\r \n\n[hi][k]'])('locates both href losses in the definition of %j', (source) => {
  const startOffset = source.indexOf('u')
  const { diagnostics } = formatWithDiagnostics(source)
  expect(diagnostics).toHaveLength(2)
  for (const entry of diagnostics) expect(entry.range).toEqual({ startOffset, endOffset: startOffset + 2 })
})
