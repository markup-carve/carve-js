import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'

it.each([
  ['[k]: ', 'u\r'],
  ['*[ABC]: ', '\0abc\r'],
  ['```\n', '\0a\r'],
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

it('excludes the CRLF before a definition tail', () => {
  const result = formatWithDiagnostics('[k]: u\r\r\n {.a}')
  expect(result.diagnostics[0]?.range).toEqual({ startOffset: 5, endOffset: 7 })
})

it.each([
  ['{title="[x]: z"}\n[k]: u\r', 22, 24],
  ['*[ABC]: ab\n  cd\r', 8, 16],
  ['`abc\r\r\nxyz`{title="xyz"}', 1, 10],
  ['```\nx\r\r\n\n```', 4, 8],
])('excludes syntax around the field in %j', (source, startOffset, endOffset) => {
  const result = formatWithDiagnostics(source)
  expect(result.diagnostics.at(-1)?.range).toEqual({ startOffset, endOffset })
})

it.each([
  ['%%% hi\r', 4, 7],
  ['%%% hi\r\r\n%%%', 4, 7],
  ['> `a\r\r\n> >`', 3, 10],
  ['%% hi\r ', 3, 6],
  ['{title="\r*[X]: z"}\n*[A]: x\r', 25, 27],
])('keeps content distinct from prefixes and padding in %j', (source, startOffset, endOffset) => {
  expect(formatWithDiagnostics(source).diagnostics.at(-1)?.range).toEqual({ startOffset, endOffset })
})

it.each([
  ['`a\r\r\nx``y`', 1, 9],
  ['!`a\r\r\nx`', 2, 7],
  ['$`a\r\r\nx`', 2, 7],
  ['`a\r\r\nx`{=html}', 1, 6],
  ['`a\r  \nb`', 1, 7],
  ['---\nx\r\r\n---', 4, 6],
  ['%% \uD800\r', 3, 7],
  ['{% abc\r\r\n %}', 3, 9],
])('locates the original value between matching delimiters in %j', (source, startOffset, endOffset) => {
  expect(formatWithDiagnostics(source).diagnostics.at(-1)?.range).toEqual({ startOffset, endOffset })
})

// carve#8634
it.each([
  ['- ', '[ ]'],
  ['1. ', '[x]'],
  ['> - ', '[-]'],
  ['é\n\n-{k="[ ]"} ', '[X]'],
  ['- - ', '[?]'],
])('locates the lost task behind %j', (prefix, box) => {
  const { diagnostics } = formatWithDiagnostics(`${prefix}${box} \r`)
  const startOffset = Buffer.byteLength(prefix)
  expect(diagnostics.map(({ path, range }) => [path?.split('/').at(-1), range])).toEqual([
    ['task', { startOffset, endOffset: startOffset + 3 }],
    ['value', { startOffset: startOffset + 4, endOffset: startOffset + 5 }],
  ])
})
