import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../public/index.ts'

it.each([
  ['[a](file:a\\)b)', 'file:a\\)b'],
  ['![a](file:a\\(b "caption")', 'file:a\\(b'],
  ['> [é](file:a\\\\b)', 'file:a\\\\b'],
  ['[a](file:(b))', 'file:(b)'],
  ['| [a](file:a\\|b) |', 'file:a\\|b'],
  ['[file:x](file:x)', 'file:x'],
  ['[a](file:a\\)b) file:a)b', 'file:a\\)b'],
])('points at the authored destination of %s', (source, raw) => {
  const startOffset = Buffer.byteLength(source.slice(0, source.indexOf('](') + 2))
  const endOffset = startOffset + Buffer.byteLength(raw)
  expect(renderWithDiagnostics(source).diagnostics).toMatchObject([
    { code: 'destination-denied', range: { startOffset, endOffset } },
  ])
})

it('separates the enclosing destination from an image with the same decoded URL', () => {
  const { diagnostics } = renderWithDiagnostics('[![a](file:a\\(b\\))](file:a(b))')
  expect(diagnostics.map(entry => entry.range)).toEqual([
    { startOffset: 20, endOffset: 29 },
    { startOffset: 6, endOffset: 17 },
  ])
})

it('skips apparent tails inside a long code label', () => {
  const label = '[`' + '](file:'.repeat(2000) + '`]'
  expect(renderWithDiagnostics(label + '(file:x)').diagnostics[0]?.range)
    .toEqual({ startOffset: label.length + 1, endOffset: label.length + 7 })
})

it.each([
  ['![a\\](file:a\\(b\\))](file:a(b))', 20, 29],
  ['![![a](file:a\\(b\\))](file:a(b))', 21, 30],
  ['| [a](file:a\\|b\\) "`](file:a|b\\))`") |', 6, 17],
])('ignores apparent tails in the alt and title of %s', (source, startOffset, endOffset) => {
  expect(renderWithDiagnostics(source).diagnostics[0]?.range).toEqual({ startOffset, endOffset })
})

it.each([
  ['{$v}: [![x](file:z)](file:z)\n\n{{ $v }}', 21],
  ['{$v}: bar\n\n[![a](foo){{ $v }}](file:x)', 31],
  ['{$v}: bar\n\n[![a](file:x){{ $v }}](file:x)', 34],
])('uses the authored boundary when expanding %s', (source, startOffset) => {
  expect(renderWithDiagnostics(source).diagnostics[0]?.range).toEqual({ startOffset, endOffset: startOffset + 6 })
})

it('keeps an included image in its own file when the parent has no label', () => {
  const text = '![' + '\\]'.repeat(2000) + '](file:x)'
  const { diagnostics } = renderWithDiagnostics('{{ a.crv }}\n\n' + 'a'.repeat(text.length), {
    includes: { resolver: () => ({ text, id: 'a.crv' }) },
  })
  expect(diagnostics[0]).toMatchObject({ file: 'a.crv', code: 'destination-denied' })
})
