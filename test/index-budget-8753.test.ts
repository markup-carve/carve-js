// An index entry costs what the file of its index resolves it to, and what the profile writes for it (carve#8753).
import { describe, expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { HeadingDestinations } from '../src/extensions/index-cost.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { type Block, type DocumentNode, type Node, parse, render, renderWithDiagnostics, type RenderOptions } from '../src/index.ts'
import { describeGrowth, growth } from './helpers/growth.ts'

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
    ['a heading in a note that only an entry of a used snippet names',
      { source: `{$s}: :index[[a][Some][^n]]\n\n{{ $s }}\n\n${note('@')}INDEXES` }],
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
    ['a heading in a note that only another extension of an unused snippet names',
      { source: '{$s}: :other[x[^n]]\n\n' + note('@') + ':index[[a][Some]]\n\nINDEXES' }],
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

it('the index budget does not count a note that only a later use of an entry in an unused snippet names', () => {
  const source = ':index[[a][Some]]\n\n{$s}: :index[[a][Some][^n]]\n\n' + note('@') + 'INDEXES'
  expect(indexes({ source }).links).toBe(INDEXES)
})

it('the index budget counts the same notes without diagnostics, where a parsed mark has no position', () => {
  const { extensions, renderers } = index()
  const child = filled(`${note('@')}:index[[a][Some]]\n`)
  const html = render(filled('x[^n]\n\n[^n]: own\n\n{{ c }}\n\nINDEXES'), {
    extensions, renderers, includes: { resolver: () => ({ text: child, id: 'c' }) },
  })
  expect(html.split('href="#idx-').length - 1).toBe(INDEXES)
})

type Child = DocumentNode['children'][number]
type Edit = (children: Child[]) => Child[]

/** An extension whose document transform runs before that of the index and edits the blocks of every file. */
function editing(edit: Edit): ExtensionDefinition {
  const files = (children: Child[]): Child[] => edit(children).map((node) => {
    if (node.type === 'include' && node.children !== undefined) node.children = files(node.children)
    return node
  })
  const transform = (view: DocumentNode): DocumentNode => {
    view.children = files(view.children)
    return view
  }
  return { name: 'ex.edit', version: '1', props: {}, slots: {}, children: 'none', documentTransform: { transform } }
}

const isKind = (type: Node['type']) => (node: Node): boolean => node.type === type

describe('the index budget counts the heading of a note that a snippet copy names after a transform', () => {
  const own = '[^n]: own\n\n'
  const edits: [string, Edit][] = [
    ['removed the definitions', (children) => children.filter((node) => !isKind('snippet_definition')(node))],
    ['moved the definitions', (children) => [...children.filter((node) => !isKind('snippet_definition')(node)),
      ...children.filter(isKind('snippet_definition'))]],
    ['removed the includes', (children) => children.filter((node) => !isKind('include')(node))],
    ['unwrapped the includes', (children) => children.flatMap<Child>((node) => node.type === 'include' ? node.children ?? [] : [node])],
    ['gave each mark a position', (children) => {
      const pos = { startLine: 1, endLine: 1, startColumn: 1, endColumn: 2, startOffset: 0, endOffset: 1 }
      for (const node of children) {
        if (node.type === 'paragraph') for (const mark of node.children) if (mark.type === 'footnote_ref') mark.pos = pos
      }
      return children
    }],
    ['copied the includes', (children) => children.flatMap<Child>((node) => node.type === 'include' ? [node, node] : [node])],
  ]
  it.each(edits)('%s', (_name, edit) => {
    const { extensions, renderers } = index()
    const child = filled(`{$s}: x[^n]\n\n${note('@')}`)
    for (const source of [`{{ c }}\n\n{{ $s }}\n\n${own}`, `{{ $s }}\n\n${own}{{ c }}\n\n`]) {
      const html = render(filled(`${source}:index[[a][Some]]\n\nINDEXES`), {
        extensions: [editing(edit), ...extensions ?? []], renderers, includes: { resolver: () => ({ text: child, id: 'c' }) },
      })
      expect(html).toContain(`<a href="#${VALUE}">`)
      expect(html.length).toBeLessThan(1_150_000)
    }
  })
})

it('a snippet copy of a removed include does not make the notes of an include in it count', () => {
  const { extensions, renderers } = index()
  const files: Record<string, string> = { c: '{$s}: x[^n]\n\n[^n]: own\n\n{{ d }}\n', d: filled(note('@')) }
  const edit: Edit = (children) => children.filter((node) => !isKind('include')(node))
  const html = render(filled('{{ c }}\n\n{{ $s }}\n\n:index[[a][Some]]\n\nINDEXES'), {
    extensions: [editing(edit), ...extensions ?? []], renderers,
    includes: { resolver: ({ path }) => ({ text: files[path] ?? '', id: path }) },
  })
  expect(html.split('href="#idx-').length - 1).toBe(INDEXES)
})

it('the lookup of a heading costs the same for each file, however many use the same note keys', () => {
  const mark = (key: string): Block => ({ type: 'paragraph', children: [{ type: 'footnote_ref', namespace: 'footnote', key }] })
  const file = (): Block => ({ type: 'include', path: 'c', children: [mark('a'),
    { type: 'footnote', namespace: 'footnote', key: 'a', children: [mark('b')] },
    { type: 'footnote', namespace: 'footnote', key: 'b', children: [] }] })
  const view = (files: number): DocumentNode => {
    const tree = parse('{$s}: x\n\n= Some\n')
    tree.children.push(...Array.from({ length: files }, file))
    return tree
  }
  // Linear work grows 8 times, one bucket of notes for each file 64 times.
  const grew = growth((tree: DocumentNode) => new HeadingDestinations(tree, []).of('Some'), [view(500), view(4000)], 28)
  expect(grew.ratio, describeGrowth(grew)).toBeLessThan(28)
})
