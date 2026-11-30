// carve#7152: the apostrophe is its own smart punctuation kind, `’` in every locale (C2-I-105, C2-X-075).
import { describe, expect, it } from 'vitest'
import { format, lint, parse, render } from '../public/index.ts'
import { smartQuotes, withExtensions } from '../public/extensions.ts'
import { toMarkdown, toPlainText } from '../src/export/index.ts'

function kinds(source: string): string[] {
  const out: string[] = []
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    if (record['type'] === 'smart_punctuation' && record['source'] === '\'') out.push(record['kind'] as string)
    for (const value of Object.values(record)) if (Array.isArray(value)) value.forEach(walk)
  }
  walk(parse(source))
  return out
}

function localized(source: string, locale: string): string {
  const { extensions, renderers } = withExtensions(smartQuotes({ locale }))
  return render(source, { extensions, renderers, smartTypography: true })
}

describe('the apostrophe kind (carve#7152)', () => {
  it('gives the kind to a quote between two word characters and before an ASCII digit only', () => {
    expect(kinds('It\'s \'q\' \'90s x{%c%}\'s é\'1\n'))
      .toEqual(['apostrophe', 'left_single_quote', 'right_single_quote', 'apostrophe', 'apostrophe', 'apostrophe'])
    // A mark, an atom and a bracket are no neighbors (C2-I-104).
    expect(kinds('*It*\'s `x`\'s [b](/u)\'s x\'*s*\n'))
      .toEqual(['right_single_quote', 'right_single_quote', 'right_single_quote', 'right_single_quote'])
  })

  it.each([
    ['en', '<p>It’s “q” ‘x’</p>'],
    ['de', '<p>It’s „q“ ‚x‘</p>'],
    ['fr', '<p>It’s «&nbsp;q&nbsp;» ‹&nbsp;x&nbsp;›</p>'],
    ['ja', '<p>It’s 「q」 『x』</p>'],
  ])('keeps the apostrophe under the locale %s', (locale, html) => {
    expect(localized('It\'s "q" \'x\'\n', locale)).toBe(html)
  })

  it('takes closeSingleQuote of the library call, and ’ for a definition without its own', () => {
    const { extensions, renderers } = withExtensions(smartQuotes({ locale: 'de', closeSingleQuote: '!' }))
    expect(render('It\'s \'x\'\n', { extensions, renderers, smartTypography: true })).toBe('<p>It!s ‚x!</p>')
    const bare = [{ name: 'my.quotes', version: '1', props: {}, slots: {}, quotes: ['a', 'b', 'c', 'd'] as const }]
    expect(render('It\'s \'x\'\n', { extensions: bare, smartTypography: true })).toBe('<p>It’s cxd</p>')
    expect(() => render('a\n', { extensions: [{ ...bare[0]!, apostrophe: 1 as never }] })).toThrow(/apostrophe/)
  })

  it('reaches heading ids, plain text and Markdown with the locale', () => {
    expect(localized('# It\'s\n', 'de')).toBe('<section id="It-s">\n  <h1>It’s</h1>\n</section>')
    const { extensions } = withExtensions(smartQuotes({ locale: 'de' }))
    expect(toPlainText(parse('It\'s \'x\'\n'), { extensions }).output).toBe('It’s ‚x‘\n')
    expect(toMarkdown(parse('It\'s \'x\'\n'), { extensions }).output).toBe('It’s ‚x‘\n')
  })

  it('writes the apostrophe back as typed and lint reports it as no sign', () => {
    for (const source of ['It\'s \'90s\n', 'x{% c %}\'s\n']) expect(format(source)).toBe(source)
    expect(lint('It\'s \'90s\n', { rules: { 'djot-typography-sign': 'on' } }).map((d) => d.code)).toEqual([])
  })
})
