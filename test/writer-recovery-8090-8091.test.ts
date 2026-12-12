import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { formatWithDiagnostics } from '../src/format.ts'
import { writeTreeWithStats, writeWithDiagnostics } from '../src/write.ts'

it('carve#8090: keeps a first paragraph with a frontmatter-shaped dash on line one', () => {
  const input = ' ---\n---\n= ading that\n'
  const expected = '\n---\n---\n= ading that\n'
  const written = formatWithDiagnostics(input)
  expect(written).toEqual({ source: expected, diagnostics: [] })
  expect(formatWithDiagnostics(expected)).toEqual(written)
})

it('carve#8091: escapes text backticks across link boundaries in imported headings', () => {
  const html = '<p>intro</p><section id="a-a"><h1>_<a href="">`a</a>_ a`</h1></section>' +
    '<section id="a-a-2"><h1>_<a href="">`a</a>_ a`</h1></section>'
  const expected = 'intro\n\n{#a-a}\n= _[\\`a]()_ a\\`\n\n{#a-a-2}\n= _[\\`a]()_ a\\`\n'
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe(expected)
  expect(imported.diagnostics).toEqual([])
  expect(writeWithDiagnostics(imported.tree)).toEqual({ source: expected, diagnostics: [] })
  expect(formatWithDiagnostics(expected).source).toBe(expected)
  const repaired = writeTreeWithStats(imported.tree, undefined, 'repair')
  const planned = writeTreeWithStats(imported.tree, undefined, 'plan')
  expect(planned.output).toEqual(repaired.output)
  expect(planned.stats.parses).toBeLessThanOrEqual(repaired.stats.parses)
})
