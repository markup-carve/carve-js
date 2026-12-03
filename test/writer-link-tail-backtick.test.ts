import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { render } from '../src/index.ts'

it('keeps a link when a backtick in its label pairs with one after its tail', () => {
  for (const [html, source] of [
    ['<p><a href="https://x.y">a`b</a>`</p>', '[a\\`b](https://x.y)\\`\n'],
    ['<blockquote><p><a href="https://x.y">a`b</a>`</p></blockquote>', '> [a\\`b](https://x.y)\\`\n'],
    ['<ul><li><a href="https://x.y">a`b</a>`</li></ul>', '- [a\\`b](https://x.y)\\`\n'],
  ] as const) {
    const result = importDocument(html, { from: 'html' })
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
    expect(render(result.source)).toContain('<a href="https://x.y">a`b</a>`')
  }
})

// carve#7043, carve#7461: the importer keeps the authored backtick, as 0.1 did.
it.each([
  ['markdown', '<https://foo.bar.`baz>`\n', '[https://foo.bar.\\`baz](https://foo.bar.`baz)\\`\n'],
  ['gfm', '<http://foo.bar.`baz>`\n', '[http://foo.bar.\\`baz](http://foo.bar.`baz)\\`\n'],
] as const)('writes the %s autolink import without a link loss', (from, input, source) => {
  const result = importDocument(input, { from })
  expect(result.source).toBe(source)
  if (from === 'gfm') {
    // carve#7059: construct assessments do not make a preserved link a loss.
    expect(result.diagnostics.map(entry => [entry.code, entry.sourceLine, entry.fidelity, entry.severity, entry.confidence]))
      .toEqual([
        ['markdown-paragraph', 1, 'preserved', 'info', 'exact'],
        ['markdown-autolink', 1, 'normalized', 'info', 'exact'],
      ])
  } else expect(result.diagnostics).toEqual([])
})
