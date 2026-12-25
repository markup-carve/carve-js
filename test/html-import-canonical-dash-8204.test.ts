import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

it('writes the canonical escape set for HTML paragraphs with footnote-shaped text', () => {
  const html = '<p>[^1]: - a\n-</p>'
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe('\\[^1]: \\- a\n-\n')
  expect(formatWithDiagnostics(imported.source).source).toBe(imported.source)
})

it.each([
  ['markdown', '[^x]: - text\n', '\\[^x]: \\- text\n'],
  ['gfm', '\\[^x]: - text\n', '\\[^x]: \\- text\n'],
  ['djot', '\\[^x]: - text\n', '\\[^x]: \\- text\n'],
  // A quote holds no footnote definition, so nothing opens a list there.
  ['markdown', '> [^x]: - text\n', '> \\[^x]: - text\n'],
  ['markdown', 'a\n\n[^x]: - b\n\n[^y]: - c\n', 'a\n\n\\[^x]: \\- b\n\n\\[^y]: \\- c\n'],
] as const)('C2-W-088: the %s import of %j writes what fmt writes', (from, input, expected) => {
  const { source } = importDocument(input, { from })
  expect(source).toBe(expected)
  expect(formatWithDiagnostics(source).source).toBe(source)
})
