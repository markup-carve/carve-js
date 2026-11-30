// carve#7132: with smart typography off, generated plain text writes smart punctuation as its source, as 0.1 did.
import { describe, expect, it } from 'vitest'
import { parse, render, renderWithDocumentTransforms } from '../public/index.ts'
import { index, smartQuotes, withExtensions } from '../public/extensions.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const source = '# "Q" it\'s\n\n</#Q-it-s>\n\n- [ ] "q"\n'

function indexed(input: string, smartTypography: boolean): string {
  const bundle = withExtensions(index())
  return renderWithDocumentTransforms(input, bundle.transforms ?? [],
    { extensions: bundle.extensions, renderers: bundle.renderers, smartTypography }).html
}

describe('generated text with smart typography off (carve#7132)', () => {
  it('writes the cross-reference text and the task name with the source spelling', () => {
    expect(render(source, { smartTypography: false })).toBe('<section id="Q-it-s">\n' +
      '  <h1>"Q" it\'s</h1>\n' +
      '  <p><a href="#Q-it-s">"Q" it\'s</a></p>\n' +
      '  <ul class="task-list">\n' +
      '    <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="&quot;q&quot;"> "q"</li>\n' +
      '  </ul>\n' +
      '</section>')
  })

  it('keeps the glyphs while smart typography is on', () => {
    const html = render('# "Q" a--b\n\n</#Q-a-b>\n\n- [ ] "q"...\n', { smartTypography: true })
    expect(html).toContain('<a href="#Q-a-b">“Q” a–b</a>')
    expect(html).toContain('aria-label="“q”…"')
  })

  it('writes the source in the profiled render and in the index back-link names', () => {
    expect(render('- [ ] "q" a--b\n', { smartTypography: false, profile: 'comment' }))
      .toContain('aria-label="&quot;q&quot; a--b"')
    expect(indexed(':index["quoted" term]\n\n::: index\n:::\n', false)).toContain('aria-label="Back to &quot;quoted&quot; term"')
    expect(indexed(':index["quoted" term]\n\n::: index\n:::\n', true)).toContain('aria-label="Back to “quoted” term"')
  })

  it('writes the source over custom quote glyphs', () => {
    const { extensions, renderers } = withExtensions(smartQuotes({ locale: 'de' }))
    expect(render(source, { extensions, renderers, smartTypography: false })).toContain('<a href="#Q-it-s">"Q" it\'s</a>')
  })

  it('keeps the ids and the heading references of either spelling', () => {
    const html = render('# "Q" a--b\n\n[“Q” a–b][]\n\n["Q" a--b][]\n', { smartTypography: false })
    expect(html).toContain('<section id="Q-a-b">')
    expect(html.match(/<a href="#Q-a-b">/gu)).toHaveLength(2)
  })

  it.each([
    ['Markdown', toMarkdown, '[\"Q\" it\'s](#q-it-s)'],
    ['plain', toPlainText, '\n"Q" it\'s\n'],
    ['ANSI', toAnsi, '\u001b[34m"Q" it\'s\u001b[0m'],
  ] as const)('writes the source in the %s export', (_target, write, expected) => {
    expect(write(parse(source), { smartTypography: false }).output).toContain(expected)
    expect(write(parse(source), { smartTypography: true }).output).toContain('“Q” it’s')
  })
})
