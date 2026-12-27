// Content that an import changed without a report.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

it.each(['code', 'noparse', 'c', 'icode'])('C2-T-077: a bracket in [%s] hides no closing tag', (name) => {
  const { source, diagnostics } = importDocument(`[${name}]x = "[a b";[/${name.toUpperCase()}]\n\n[b]Next[/b]`, { from: 'bbcode' })
  const html = render(source)
  expect(html).toContain('x = ')
  expect(html).toContain('[a b')
  expect(html).not.toContain(`[${name}]`)
  expect(html).toContain('<strong>Next</strong>')
  expect(diagnostics).toEqual([])
})

it('C2-T-077: tags in a protected tag stay text, and one without a closer is text itself', () => {
  expect(importDocument('[c][b]x[/b] [/c y[/c] [i]z[/i]', { from: 'bbcode' }).source).toBe('`[b]x[/b] ` /z/\n')
  expect(render(importDocument('[b]a[/b] [code]x [i]y[/i]', { from: 'bbcode' }).source)).toBe('<p><strong>a</strong> [code]x [i]y[/i]</p>')
})

it.each(["$'", '$&', '$`', '$$'])('writes the note label %s in a GFM table as it stands', (sign) => {
  const label = `${sign}\\|b`
  const { source, tree } = importDocument(`| A |\n| --- |\n| hi[^${label}] |\n\n[^${label}]: Hi\n`, { from: 'gfm', strictLosses: true })
  expect(source).toBe(`|= A |\n| hi[^${label}] |\n\n[^${label}]: Hi\n`)
  expect(render(source)).toBe(render(tree))
})

it.each([
  '| A |\n| --- |\n|\u00a060\u00a0|\n',
  '| A |\n| --- |\n| \u300060 |\n',
  '| A |\n|\u00a0--- |\n| A |\n',
  '| A |\n| --- |\n|\t60 |\n',
])('reads the edges of a table cell as the full GFM importer does: %j', (input) => {
  expect(importDocument(input, { from: 'gfm' }).source).toBe(importDocument(input, { from: 'gfm', constructs: true }).source)
})

it('keeps a no-break space at the edge of a cell', () => {
  expect(importDocument('| A |\n| --- |\n|\u00a060\u00a0|\n', { from: 'gfm' }).source).toBe('|= A |\n| \u00a060\u00a0 |\n')
})

it.each(["$'", '$&', '$`', '$$'])('writes raw HTML with %s in an abbreviation as it stands', (sign) => {
  const { source } = importDocument(`*[HT]: x <kbd a="${sign}">y</kbd> z\n\nHT is\n`, { from: 'gfm' })
  expect(source).toContain(`<kbd a="${sign}">`)
})
