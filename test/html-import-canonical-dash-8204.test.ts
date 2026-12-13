import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

it('writes the canonical escape set for HTML paragraphs with footnote-shaped text', () => {
  const html = '<p>[^1]: - a\n-</p>'
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe('\\[^1]: \\- a\n-\n')
  expect(formatWithDiagnostics(imported.source).source).toBe(imported.source)
})

it('keeps the legacy Markdown import spelling outside the HTML contract', () => {
  expect(importDocument('[^x]: - text\n', { from: 'markdown' }).source).toBe('\\[^x]: - text\n')
})
