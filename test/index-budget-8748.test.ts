// An index entry costs what this render writes, resolved in the file that the index stands in (carve#8748).
import { describe, expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/index.ts'

const INDEXES = 60
const VALUE = 'a'.repeat(30_000)

interface Case { source: string, options?: { roundtrip?: boolean, rawHtml?: boolean, urlPolicy?: { deny: string[] } }, child?: string }

function filled(text: string): string {
  return text.replaceAll('@', VALUE).replaceAll('INDEXES', '::: index\n:::\n\n'.repeat(INDEXES))
}

function indexes({ source, options, child }: Case): { bytes: number, links: number } {
  const { extensions, renderers } = index()
  const { html } = renderWithDiagnostics(filled(source), {
    ...options, extensions, renderers,
    includes: { resolver: ({ path }) => child === undefined ? { error: 'not-found' } : { text: filled(child), id: path } },
  })
  return { bytes: html.length, links: html.split('href="#idx-').length - 1 }
}

const DENY_BAR = { urlPolicy: { deny: ['bar'] } }
const DENY_FOO = { urlPolicy: { deny: ['foo'] } }
const ROUNDTRIP = { roundtrip: true }
const TERM = ':index[[a][r]]\n\n'
const LONG = '[r]: /u {title=@}\n\n'

describe('the index budget counts', () => {
  it.each<[string, Case]>([
    ['a link that only the default policy denies', { source: ':index[[a](javascript:@)]\n\nINDEXES', options: DENY_BAR }],
    ['an image that only the default policy denies', { source: ':index[![a](javascript:@)]\n\nINDEXES', options: DENY_BAR }],
    ['the key of a reference', { source: ':index[[a][@]]\n\n[@]: /u\n\nINDEXES', options: ROUNDTRIP }],
    ['the key of a collapsed reference', { source: ':index[[@][]]\n\n[@]: /u\n\nINDEXES', options: ROUNDTRIP }],
    ['the attributes of a definition', { source: `${TERM}${LONG}INDEXES`, options: ROUNDTRIP }],
    ['attributes that the reference overrides', { source: `:index[[a][r]{title=x}]\n\n${LONG}INDEXES`, options: ROUNDTRIP }],
    ['the attributes of an image definition', { source: ':index[![a][r]]\n\n[r]: /u {#@}\n\nINDEXES', options: ROUNDTRIP }],
    ['the label of a footnote', { source: ':index[a[^@]]\n\n[^@]: note\n\nINDEXES', options: ROUNDTRIP }],
    ['raw HTML', { source: ':index[`@`{=html}]\n\nINDEXES' }],
    ['an inline footnote', { source: ':index[a^[@]]\n\nINDEXES' }],
    ['a link of a note inside a link', { source: ':index[[x^[y [z](/@)]](/u)]\n\nINDEXES' }],
    ['an undefined footnote', { source: ':index[a[^n]{ping=foo:@}]\n\nINDEXES', options: DENY_FOO }],
    ['the quotes of an undefined footnote', { source: `:index[a[^n]{title='${'"'.repeat(15_000)}'}]\n\nINDEXES` }],
    ['the marks of many collapsed references',
      { source: `:index[${'[r][] '.repeat(500)}]\n\n[r]: /u\n\nINDEXES`, options: ROUNDTRIP }],
    ['a symbol', { source: ':index[:@:]\n\nINDEXES' }],
    ['a definition of the child', { source: '[r]: /u\n\n{{ c }}\n', child: `${TERM}${LONG}INDEXES` }],
    ['an index in the child', { source: `${TERM}[r]: /u\n\n{{ c }}\n`, child: `${LONG}INDEXES` }],
    ['an index in the parent', { source: `${LONG}{{ c }}\n\nINDEXES`, child: `${TERM}[r]: /u\n` }],
    ['a definition around the child', { source: `${LONG}{{ c }}\n`, child: `${TERM}INDEXES` }],
  ])('%s', (_name, given) => {
    const { bytes, links } = indexes(given)
    expect(bytes).toBeGreaterThan(900_000)
    expect(bytes).toBeLessThan(1_150_000)
    expect(links).toBeLessThan(INDEXES)
  })
})

describe('the index budget does not count', () => {
  it.each<[string, Case]>([
    ['a link that only the render denies', { source: ':index[[a](foo:@)]\n\nINDEXES', options: DENY_FOO }],
    ['an image that only the render denies', { source: ':index[![a](foo:@)]\n\nINDEXES', options: DENY_FOO }],
    ['a definition that only the render denies', { source: `${TERM}[r]: foo:@\n\nINDEXES`, options: DENY_FOO }],
    ['a value of a URL list that only the render denies', { source: `${TERM}[r]: /u {ping=foo:@}\n\nINDEXES`, options: DENY_FOO }],
    ['the escapes of raw HTML that is written as it is',
      { source: `:index[\`${'&'.repeat(8000)}\`{=html}]\n\nINDEXES`, options: { rawHtml: true } }],
    ['the bidirectional controls of raw HTML', { source: `:index[a\`${'\u202E'.repeat(10_000)}\`{=html}]\n\nINDEXES` }],
    ['raw content of another format', { source: ':index[a`@`{=latex}]\n\nINDEXES' }],
    ['a definition of the child, in the parent', { source: '[r]: /u\n\n{{ c }}\n\nINDEXES', child: `${TERM}${LONG}` }],
  ])('%s', (_name, given) => {
    expect(indexes(given).links).toBe(INDEXES)
  })
})
