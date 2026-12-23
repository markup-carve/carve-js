import { expect, it } from 'vitest'
import { parseWithDiagnostics } from '../src/index.ts'

it('ends an incomplete fence title before the line feed even with a NUL (#6622)', () => {
  const { diagnostics } = parseWithDiagnostics('::: note "a\0b\\\nnext"\ny\n:::\n')
  expect(diagnostics).toMatchObject([
    { code: 'fence-title-syntax', range: { startOffset: 9, endOffset: 14 } },
  ])
})

it('counts original bytes before and inside consecutive parse findings (C2-B-218)', () => {
  const src = '\0�😀\n\n```js bad\0\0\r\nx\r\n```\r\n\n::: note{.x}\ny\n:::\n\n{table=""}\n```csv\na,"b\n```'
  const { diagnostics } = parseWithDiagnostics(src)
  expect(diagnostics).toMatchObject([
    { code: 'fence-title-syntax', range: { startOffset: 16, endOffset: 21 } },
    { code: 'delimited-table-malformed', range: { startOffset: 72, endOffset: 73 } },
  ])
})

it.each([
  ['{table}\n``` csv {#}\na,b\n```\n', 16, 19, 'These further words are not read'],
  ['{table}\n``` csv {1,3}\na,b\n```\n', 16, 21, 'These further words are not read'],
  ['{table}\n``` csv x\na,b\n```\n', 16, 17, 'Text after "csv" must be a quoted title'],
  ['{table}\n```tsv "T" y\na\tb\n```\n', 19, 20, 'These words follow a valid title'],
  ['> {table}\n> ``` csv~\n> a,b\n> ```\n', 19, 20, 'These further words are not read'],
])('reports the further words of a csv or tsv fence that is a table in %j (C2-B-122)', (source, startOffset, endOffset, message) => {
  const { tree, diagnostics } = parseWithDiagnostics(source)
  expect(JSON.stringify(tree)).toContain('"type":"table"')
  expect(diagnostics).toMatchObject([{ code: 'fence-title-syntax', range: { startOffset, endOffset } }])
  expect(diagnostics[0]?.message).toContain(message)
})

it('reports no further words on a table fence with valid opener parts', () => {
  expect(parseWithDiagnostics('{table}\n``` csv "T" [L] {.a}\na,b\n```\n').diagnostics).toEqual([])
})
