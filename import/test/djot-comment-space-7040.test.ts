import { expect, it } from 'vitest'
import { render, writeWithDiagnostics } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps the space after a Djot braced comment (carve#7040, 0.1 tests/djot_multiline_comment_boundaries.rs)', () => {
  for (const input of ['{% x %} z', '{% longer %} z', '> {% x %} z']) {
    const result = importDocument(input, { from: 'djot' })
    expect(render(result.source)).toContain('<p> z</p>')
    expect(result.diagnostics).toEqual([])
    expect(writeWithDiagnostics(result.document)).toMatchObject({ source: result.source, diagnostics: [] })
  }
  const note = importDocument('t[^n]\n\n[^n]: text\n {% x %} z', { from: 'djot' })
  expect(render(note.source)).toContain('<p>text\n z<a href="#fnref1"')
  expect(note.diagnostics).toEqual([])
  const authored = 'x\uE000y\uE001z'
  expect(importDocument(authored, { from: 'djot' }).source).toBe(`${authored}\n`)
  const withComment = importDocument(`{% x %} ${authored}`, { from: 'djot' })
  expect(render(withComment.source)).toBe(`<p> ${authored}</p>`)
  const heading = importDocument('# {% x %} z', { from: 'djot' })
  expect(render(heading.source)).toContain('<h1> z</h1>')
  expect(heading.diagnostics).toEqual([])
  const term = importDocument(': a\n  {% x %} z', { from: 'djot' })
  expect(render(term.source)).toContain('<dt>a\n z</dt>')
  expect(term.diagnostics).toEqual([])
  const withFrontmatter = importDocument('---\nkey: Q\n---\n\n{% x %} z', { from: 'djot' })
  expect(withFrontmatter.source).toBe('---\nkey: Q\n---\n\n{%%} z\n')
  expect(render(withFrontmatter.source)).toBe('<p> z</p>')
  expect(writeWithDiagnostics(withFrontmatter.document).source).toBe(withFrontmatter.source)
  for (const [input, source, html] of [
    ['*{% x %} z*', '{* z*}\n', '<p><strong> z</strong></p>'],
    ['![{% x %} z](foo)', '![ z](foo)\n', '<img src="foo" alt=" z">'],
    ['[{% x %} z](foo)', '[ z](foo)\n', '<p><a href="foo"> z</a></p>'],
  ] as const) {
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(source)
    expect(render(result.source)).toBe(html)
    expect(writeWithDiagnostics(result.document)).toMatchObject({ source, diagnostics: [] })
  }
  const caption = importDocument('| a |\n^ {% x %} z', { from: 'djot' })
  expect(caption.source).not.toContain('Q')
  expect(render(caption.source)).toContain('<caption> z</caption>')
  expect(writeWithDiagnostics(caption.document)).toMatchObject({ source: caption.source, diagnostics: [] })
  for (const input of ['[ a](url)\n\n{% x %}', '{% c %} a\n\n[ a](url)', '{_ a_}\n\n{% x %} b']) {
    expect(importDocument(input, { from: 'djot' }).source).not.toContain('[{%%}')
    expect(importDocument(input, { from: 'djot' }).source).not.toContain('{/{%%}')
  }
  for (const space of [' ', '  ']) {
    const hardBreak = importDocument(`a\\\n{% c %}${space}z`, { from: 'djot' })
    expect(render(hardBreak.source)).toBe(`<p>a<br>\n${space}z</p>`)
    expect(writeWithDiagnostics(hardBreak.document)).toMatchObject({ source: hardBreak.source, diagnostics: [] })
  }
})
