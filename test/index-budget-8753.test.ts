// An index entry costs what the file of its index resolves it to, and what the profile writes for it (carve#8753).
import { describe, expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { type Block, parse, render, renderWithDiagnostics, type RenderOptions } from '../src/index.ts'

const INDEXES = 60
const VALUE = 'a'.repeat(30_000)

interface Case { source: string, child?: string, options?: RenderOptions }

function filled(text: string): string {
  return text.replaceAll('@', VALUE).replaceAll('INDEXES', '::: index\n:::\n\n'.repeat(INDEXES))
}

function indexes({ source, child, options }: Case): { bytes: number, links: number } {
  const { extensions, renderers } = index()
  const { html } = renderWithDiagnostics(filled(source), {
    ...options, extensions, renderers,
    includes: { resolver: ({ path }) => child === undefined ? { error: 'not-found' } : { text: filled(child), id: path } },
  })
  return { bytes: html.length, links: html.split('href="#idx-').length - 1 }
}

const LONG = '{#@}\n= Some\n\n'
const CHILD = ':index[[a][Some]]\n\n[Some]: /path\n'
const ARTICLE: RenderOptions = { profile: 'article' }

function note(id: string, key = 'n'): string {
  return `[^${key}]: note\n\n  {id="${id}"}\n  = Some\n\n`
}

describe('the index budget counts', () => {
  it.each<[string, Case]>([
    ['the heading a copied reference falls back to', { source: `${LONG}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['the heading of a collapsed reference', { source: `${LONG}{{ c }}\n\nINDEXES`, child: ':index[[Some][]]\n\n[Some]: /path\n' }],
    ['the heading of a key with markup',
      { source: '{#@}\n= So *me*\n\n{{ c }}\n\nINDEXES', child: ':index[[a][So *me*]]\n\n[So *me*]: /path\n' }],
    ['a heading behind the index', { source: `{{ c }}\n\nINDEXES${LONG}`, child: CHILD }],
    ['a heading in a note', { source: `x[^n]\n\n${note('@')}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['the heading of the note that is used first',
      { source: `x[^b] y[^a]\n\n${note('short', 'a')}${note('@', 'b')}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['the heading of the note whose id writes the most bytes',
      { source: `x[^b] y[^a]\n\n${note('&'.repeat(6001), 'b')}${note('a'.repeat(7000), 'a')}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['the key where the heading is in an unused note',
      { source: `[^n]: note\n\n  {#short}\n  = @\n\n:index[[a][@]]\n\nINDEXES` }],
    ['a heading in a note that only a used note names',
      { source: `x[^m]\n\n[^m]: y[^n]\n\n${note('@')}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['a heading in a note that only an entry of an included file names',
      { source: `${note('@')}{{ c }}\n\nINDEXES`, child: ':index[[a][Some][^n]]\n\n[^n]: own\n' }],
    ['a heading in a note of an included file that uses it',
      { source: '{{ c }}\n\nINDEXES', child: `x[^n]\n\n${note('@')}:index[[a][Some]]\n` }],
    ['a heading in a note that only another heading names', { source: `= x[^n]\n\n${note('@')}:index[[a][Some]]\n\nINDEXES` }],
    ['a heading in a note that only an entry names', { source: `${note('@')}:index[[a][Some][^n]]\n\nINDEXES` }],
    ['raw content that the profile writes as text', { source: ':index[a`@`{=latex}]\n\nINDEXES', options: ARTICLE }],
    ['raw HTML that the profile writes as text',
      { source: `:index[a\`${'&'.repeat(6000)}\`{=html}]\n\nINDEXES`, options: { ...ARTICLE, rawHtml: true } }],
  ])('%s', (_name, given) => {
    const { bytes, links } = indexes(given)
    expect(bytes).toBeGreaterThan(900_000)
    expect(bytes).toBeLessThan(1_150_000)
    expect(links).toBeLessThan(INDEXES)
  })
})

it('the index budget counts a heading in the fallback of an extension', () => {
  const { extensions, renderers } = index()
  const tree = parse(filled(':index[[a][Some]]\n\nINDEXES'), { extensions })
  const heading = (id: string): Block => ({ type: 'heading', level: 1, attrs: { id }, children: [{ type: 'text', value: 'Some' }] })
  tree.children.push({ type: 'block_extension', name: 'ex.held', version: '1', children: [heading('short')], fallback: [heading(VALUE)] })
  tree.extensions = [...tree.extensions ?? [], { name: 'ex.held', version: '1', required: false, slots: [] }]
  const html = render(tree, { extensions, renderers })
  expect(html).toContain(`<h1 id="${VALUE}">`)
  expect(html.length).toBeLessThan(1_150_000)
})

describe('the index budget does not count', () => {
  it.each<[string, Case]>([
    ['a definition of the child with a fragment, in the parent',
      { source: '{{ c }}\n\nINDEXES', child: ':index[[a][r]]\n\n[r]: #@\n' }],
    ['a heading for an image', { source: `${LONG}{{ c }}\n\nINDEXES`, child: ':index[![a][Some]]\n\n[Some]: /path\n' }],
    ['a heading for a shortcut reference', { source: `${LONG}{{ c }}\n\nINDEXES`, child: ':index[[Some]]\n\n[Some]: /path\n' }],
    ['a later heading of the same text', { source: `= Some\n\n${LONG}{{ c }}\n\nINDEXES`, child: CHILD }],
    ['a heading in a note where the body has one', { source: `x[^n]\n\n${note('@')}{{ c }}\n\n= Some\n\nINDEXES`, child: CHILD }],
    ['a heading in an unused note', { source: `${note('@')}:index[[a][Some]]\n\nINDEXES` }],
    ['a heading in a note that only an unused snippet names',
      { source: '{$s}: x[^n]\n\n' + note('@') + ':index[[a][Some]]\n\nINDEXES' }],
    ['a later heading of the same note',
      { source: 'x[^n]\n\n[^n]: note\n\n  = Some\n\n  {#@}\n  = Some\n\n:index[[a][Some]]\n\nINDEXES' }],
    ['a heading in an unused note of an included file with the key of a used one',
      { source: 'x[^n]\n\n[^n]: own\n\n{{ c }}\n\nINDEXES', child: `${note('@')}:index[[a][Some]]\n` }],
    ['a heading in a note whose key an included file defines again',
      { source: `{{ c }}\n\n${note('@')}INDEXES`, child: 'x[^n]\n\n[^n]: own\n\n:index[[a][Some]]\n' }],
    ['a heading in a second note of the same key', { source: `x[^n]\n\n[^n]: own\n\n${note('@')}:index[[a][Some]]\n\nINDEXES` }],
    ['a heading in a note that only an unused note names',
      { source: `[^m]: y[^n]\n\n${note('@')}:index[[a][Some]]\n\nINDEXES` }],
  ])('%s', (_name, given) => {
    expect(indexes(given).links).toBe(INDEXES)
  })
})
