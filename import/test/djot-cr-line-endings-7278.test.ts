// carve#7278: a lone CR breaks a Djot line as LF and CRLF do, so CR-only input imports like its LF twin.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const cases: [string, string][] = [
  ['separated', '{.a}\n\n[^n]: note\n\nx[^n]'],
  ['attached', '{.c}\n[^n]: note\n\nx[^n]'],
  ['list', '- {.c}\n  [^n]: note\n\n  a\n\n  b\n\nx[^n]'],
  ['list-sibling', '- {.c}\n  [^n]: note\n- b\n\nx[^n]'],
  ['quote', '{.a}\n> {.b}\n> {.c}\n> [^n]: note\n>\n> x[^n]'],
  ['two-separated', '{.a}\n\n{.b}\n\n[^n]: note\n\nx[^n]'],
]

const imported = (input: string): unknown => {
  const result = importDocument(input, { from: 'djot' })
  return [result.source, result.diagnostics.map(({ code, sourceLine, range }) => [code, sourceLine, range])]
}

it.each(cases)('imports CR-only %s input like LF input (carve#7278)', (_name, input) => {
  const expected = imported(input)
  expect(imported(input.replaceAll('\n', '\r'))).toEqual(expected)
})

it('reports the blank-separated footnote attribute with CR-only line endings (carve#7278)', () => {
  const result = importDocument('{.a}\r\r[^n]: note\r\rx[^n]', { from: 'djot' })
  expect(result.source).toBe('[^n]: note\n\nx[^n]\n')
  expect(result.diagnostics.map(({ code, sourceLine, range }) => [code, sourceLine, range]))
    .toEqual([['import-attribute-dropped', 1, { startOffset: 0, endOffset: 4 }]])
})
