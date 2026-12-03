// carve#7558: the source record of a claimed div holds its title as it is spelled (C2-X-026).
import { describe, expect, it } from 'vitest'
import { type BlockExtensionNode, type DocumentNode, format, parse, tabsExtensions, writeWithDiagnostics } from '../src/index.ts'
import { detailsExtension, spoilerExtensions } from '../src/extensions/standard/details.ts'
import { termExtension } from '../src/extensions/glossary.ts'
import { mermaid } from '../src/extensions/standard/fenced-render.ts'

const extensions = [detailsExtension, ...spoilerExtensions, ...tabsExtensions, termExtension, ...mermaid().extensions]
const DEFINITIONS = '*[API]: exp\n\n[r]: https://x.org\n\n'

const TITLES = ['More', 'The *big* one', 'a `code` b', '[x](https://a.b "t")', '[API][r]', '[r]', '\\[r\\]', 'The API', "It's a -- b ...",
  'a \\"q\\" b', 'a \\*b\\*', 'H{~2~}O', '$`x^2`', ':spoiler[y *z*]', ':term[API]', '![i](a.png)', '[x]{.c}', '/a *b*/', 'tail \\\\',
  'é 日本: x?', '']
const FORMS: [string, (title: string) => string][] = [
  ['details', (title) => `::: details "${title}"\nx\n:::\n`],
  ['details with a label and attributes', (title) => `{#i .c}\n::: details "${title}" [lab]\nx\n:::\n`],
  ['an empty details', (title) => `::: details "${title}"\n:::\n`],
  ['a nested spoiler', (title) => `:::: details "${title}"\n::: spoiler "${title}"\nx\n:::\n::::\n`],
  ['a tab', (title) => `:::: tabs "${title}"\n::: tab "${title === '' ? 'A' : title}"\nx\n:::\n::::\n`],
  ['a quote', (title) => `> ::: details "${title}"\n> x\n> :::\n`],
  ['a mermaid fence', (title) => '```mermaid "' + title + '"\nx\n```\n'],
]

function source(document: DocumentNode): BlockExtensionNode['source'] {
  return (document.children[0] as BlockExtensionNode).source
}

describe('carve#7558: the title of a claimed div', () => {
  it.each(FORMS)('C2-X-027: keeps each title of %s with and without the extension', (_name, form) => {
    for (const title of TITLES) {
      const text = format(DEFINITIONS + form(title))
      expect(format(text, { extensions })).toBe(text)
      const written = writeWithDiagnostics(parse(text, { extensions }))
      expect([written.source, written.diagnostics]).toEqual([text, []])
    }
  })

  it('C2-X-026: records the spelling of a div title and the text of a fence title', () => {
    expect(source(parse('::: details "The *big* \\"one\\""\nx\n:::\n', { extensions }))?.title).toBe('The *big* \\"one\\"')
    expect(source(parse('```mermaid "a *b* \\"c\\""\nx\n```\n', { extensions }))?.title).toBe('a *b* "c"')
  })

  it('C2-X-023: writes the fallback where the recorded title is not canonical', () => {
    for (const title of ['a "b"', 'a "b" [c]', 'a" [b] "', 'a\nb', '{*b*}', ' x ']) {
      const tree = parse('::: details "T"\nx\n:::\n', { extensions, positions: false })
      source(tree)!.title = title
      for (const options of [undefined, { extensions }]) {
        const written = writeWithDiagnostics(tree, options)
        expect(written.source, title).toBe('*T*\n\nx\n')
        expect(written.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
      }
    }
  })

  it('C2-X-023: does not read a recorded title as the label of the opener', () => {
    for (const title of ['a" [b', 'a\\\\" [b', 'a\\']) {
      const tree = parse('::: details "T" [c]\nx\n:::\n', { extensions, positions: false })
      source(tree)!.title = title
      expect(writeWithDiagnostics(tree).diagnostics.map((entry) => entry.code), title).toEqual(['structure-unspellable'])
    }
  })

  it('C2-X-023: keeps a title over a body whose text holds a colon run', () => {
    const written = writeWithDiagnostics(parse('::: details "The *big* one"\n```\n:::\n```\n:::\n', { extensions }))
    expect(written.diagnostics).toEqual([])
    expect(written.source).toContain('details "The *big* one"')
  })
})
