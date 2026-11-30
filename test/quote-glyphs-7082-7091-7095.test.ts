// Ports carve-rs 0.1.14 tests/quotes_only_typography.rs: 0.1 quotes-source mode is `smartQuotes` with straight glyphs.
import { describe, expect, it } from 'vitest'
import { parse, render, renderWithDocumentTransforms } from '../public/index.ts'
import { index, smartQuotes, withExtensions } from '../public/extensions.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const straight = smartQuotes({ openDoubleQuote: '"', closeDoubleQuote: '"', openSingleQuote: "'", closeSingleQuote: "'" })
const { extensions, renderers } = withExtensions(straight)
const options = { extensions, renderers, smartTypography: true }

function indexed(source: string): string {
  const bundle = withExtensions(straight, index())
  return renderWithDocumentTransforms(source, bundle.transforms ?? [],
    { extensions: bundle.extensions, renderers: bundle.renderers, smartTypography: true }).html
}

/** The default render with each curly quote written straight: escaped inside an attribute, as is in text. */
function straightened(html: string): string {
  const text = (value: string) => value.replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'")
  return html.replace(/(="[^"]*")|([^=]+|=)/gu, (whole, attribute: string | undefined) => attribute === undefined
    ? text(whole)
    : attribute.replace(/[“”]/gu, '&quot;').replace(/[‘’]/gu, '&apos;'))
}

describe('custom quote glyphs (carve#7082, #7091, #7095)', () => {
  it('writes the apostrophe with the closing single quote (carve#7082, C2-I-105)', () => {
    expect(render('He said "hi"; it\'s fine...\n', options)).toBe('<p>He said "hi"; it\'s fine…</p>')
  })

  it('writes the custom glyphs in task names, cross-references and index names (carve#7095)', () => {
    expect(render('- [ ] "q"\n', options)).toBe('<ul class="task-list">\n' +
      '  <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="&quot;q&quot;"> "q"</li>\n</ul>')
    expect(render('- [ ] Don\'t "guess"... a--b\n', options)).toContain('aria-label="Don&apos;t &quot;guess&quot;… a–b"')
    expect(render('# "Q"\n\n</#Q>\n', options)).toBe('<section id="Q">\n  <h1>"Q"</h1>\n  <p><a href="#Q">"Q"</a></p>\n</section>')
    expect(indexed(':index["quoted" term]\n\n::: index\n:::\n')).toContain('aria-label="Back to &quot;quoted&quot; term"')
  })

  it.each([['Markdown', toMarkdown], ['plain', toPlainText], ['ANSI', toAnsi]] as const)(
    'reaches the %s export with the other substitutions on (carve#7091)', (_target, write) => {
      const document = parse('He said "hi"... a--b\n')
      expect(write(document, { extensions }).output).toBe('He said "hi"… a–b\n')
      expect(write(document).output).toBe('He said “hi”… a–b\n')
    })

  it('changes nothing while smart typography is off, and leaves authored glyphs', () => {
    expect(render('He said "hi"; it\'s fine...\n', { ...options, smartTypography: false })).toBe('<p>He said "hi"; it\'s fine...</p>')
    expect(render('“typed” ‘quotes’ it’s\n', options)).toBe('<p>“typed” ‘quotes’ it’s</p>')
    expect(toPlainText(parse('"hi"\n'), { extensions, smartTypography: false }).output).toBe('"hi"\n')
  })

  it('refuses an extensions export option that is no list', () => {
    expect(() => toMarkdown(parse('a\n'), { extensions: 'x' as never })).toThrow(/extensions/)
  })

  it('agrees with the default render straightened on 1,000 generated variants', () => {
    const sources = variants()
    expect(sources.length).toBeGreaterThanOrEqual(1000)
    expect(sources.flatMap(difference).slice(0, 5)).toEqual([])
  })
})

/** Quote shapes inside container, mark and link hosts, with tails that carry other smart punctuation. */
function variants(): string[] {
  const quotes = ['"q"', "'q'", "it's", '"it\'s"', "rock 'n' roll", "'90s", '"a" \'b\'']
  const hosts: ((text: string) => string)[] = [
    (text) => text, (text) => `> ${text}`, (text) => `- ${text}`, (text) => `- [ ] ${text}`, (text) => `# ${text}`,
    (text) => `*${text}*`, (text) => `[${text}](u)`, (text) => `{${text}}{.c}`, (text) => `| ${text} |`,
    (text) => `# ${text}\n\n</#${text.replace(/\W+/gu, '-').replace(/^-|-$/gu, '') || 'x'}>`,
  ]
  const tails = ['', '...', ' a--b', ' and more', '; x', ' "t"']
  return quotes.flatMap((quote) => hosts.flatMap((host) => tails.flatMap((tail) =>
    ['', 'w ', '('].map((lead) => `${host(`${lead}${quote}${tail}`)}\n`))))
}

function difference(source: string): string[] {
  const found: string[] = []
  const expected = straightened(render(source, { smartTypography: true }))
  const actual = render(source, options)
  if (actual !== expected) found.push(`${JSON.stringify(source)}\n${actual}\n${expected}`)
  const exported = toPlainText(parse(source), { extensions }).output
  const plain = toPlainText(parse(source)).output.replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'")
  if (exported !== plain) found.push(`plain ${JSON.stringify(source)}\n${exported}\n${plain}`)
  return found
}
