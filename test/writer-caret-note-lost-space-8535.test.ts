import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format, formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { childNodes, type DocumentNode } from '../src/ast.ts'
import { writtenAs } from './support/written-as.ts'

const link = (text: string): string => `<a href="u">${text}</a>`

describe('C2-W-125 case eight: a text ^[ stays bare only before a caret pair that it lets form (carve#8535)', () => {
  it.each([
    ['CC-8582', `^[a]${link('^b')}`, '^\\[a][\\^b](u)'],
    ['CC-8583', `^[a]${link('^')}]`, '^[a\\][^](u)\\]'],
    ['CC-8584', `^[a]${link('^b')} [`, '^\\[a][\\^b](u) \\['],
    ['CC-8585', `^[a]${link('^b')}[`, '^\\[a][\\^b](u)\\['],
    ['CC-8586', `^[a]${link('^b')}[a](u)`, '^\\[a][\\^b](u)\\[a](u)'],
    ['CC-8587', `^[a]${link('^')}]]`, '^[a\\][^](u)\\]\\]'],
    ['CC-8620', `^[${link('^')} [[^[b]`, '^\\[[\\^](u) \\[\\[^\\[b]'],
    ['an emphasis behind the caret', `^[a]${link('^<em>b</em>')}`, '^\\[a][\\^/b/](u)'],
    ['a lone closer in the link text', `^[a]${link('^b]')}`, '^\\[a][\\^b\\]](u)'],
    ['a bracket pair in the link text', `^[a]${link('^[b]')}`, '^[a\\][^[b]](u)'],
    ['a closer in a code span of the link text', `^[a]${link('^<code>c]</code>')}`, '^[a\\][^`c]`](u)'],
    ['an escaped closer in a code span of the link text', `^[a]${link('^<code>c\\]</code>')}`, '^\\[a][\\^`c\\]`](u)'],
    ['a link in an emphasis', `^[a]<em>${link('^b')}</em>`, '^\\[a]/[\\^b](u)/'],
    ['a span', '^[a]<span class="c">^b</span>', '^\\[a][\\^b]{.c}'],
    ['a closer that a later note opener takes', `^[a] ^[n ${link('^')}]]`, '^[a\\] ^[n [^](u)]\\]'],
  ])('%s', (_name, html, expected) => {
    const result = importDocument(`<p>${html}</p>`, { from: 'html' })
    expect(result.source).toBe(`${expected}\n`)
    expect(format(result.source)).toBe(result.source)
  })

  it.each(['^b /[a/]', '^\n', '^ %% c ]\nb', '^b `a %% x`', '^b![x](i)', '^b </#a]b>', '^b{k="]"}', '^/b/{k="\\\\]"}', '^b`x\\ %% x`', '^b `x\u00a0%% x`', '^b{% %% a %}'])('keeps the opener bare before %j', (text) => {
    const source = `^[a\\][${text}](u)\n`
    const result = writeWithDiagnostics(parse(source))
    expect(result.diagnostics).toEqual([])
    expect(result.source).toEqual(writtenAs(source))
    expect(treesEqual(parse(result.source), parse(source))).toBe(true)
  })

  it('reads no closer from a field that has no spelling', () => {
    const tree = parse('^\\[a][\\^/b/](u)')
    const link = childNodes(tree.children[0]!).find((node) => node.type === 'link')!
    childNodes(link)[1]!.id = ']'
    expect(writeWithDiagnostics(tree).source).toBe('^\\[a][\\^/b/](u)\n')
  })

  it.each([
    ['a caret pair behind a link that is none', '^[a\\] [^b](u) [^[b]][] ^[\\]]', '^[a\\] [\\^b](u) [^[b]][] ^[\\]]'],
    ['a lone caret behind a link that is none', '^[a\\] [\\^b](u) [\\^](u)', '^[a\\] [\\^b](u) [^](u)'],
    ['a footnote reference behind two notes', '^[a\\] ^[b] [^][][^n]\\]\\]', '^[a\\] ^[b\\] [^][][^n]\\]\\]'],
    ['a pair that only the wider test keeps with its caret escaped', '^[*[^b]\\]*[\\^][b]\\]^[[^][]', '^\\[*[^b]\\]*[\\^][b]\\]^[[^][]'],
    ['an ordinary link behind a link that is none', '^[a\\][\\^b](u)[x](u)[^][]', '^[a\\][\\^b](u)[x](u)[^][]'],
    ['a bracket in a footnote label', '^[a\\]\\[^n\\][^[b]][][^[b]](u)', '^[a\\]\\[^n\\][^[b]][][^[b]](u)'],
    ['a pair that only the wider test keeps', '^[a\\][\\]\\]`]`[^][]\\][b](u)[^][]', '^[a\\][\\]\\]`]`[^][]\\][b](u)[^][]'],
  ])('loses no node: %s', (_name, source, expected) => {
    const tree = parse(`${source}\n\n[^n]: n\n`)
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics).toEqual([])
    expect(result.source).toBe(`${expected}\n\n[^n]: n\n`)
    expect(treesEqual(parse(result.source), tree)).toBe(true)
  })
})

describe('C2-W-022, C2-W-097: U+00A0 at a line end needs no doubled backslash before it (carve#8536)', () => {
  it.each([
    ['CC-8588', 'a\\\\\\ \r', 'a\\\u00a0\n'],
    ['two text backslashes', 'a\\\\\\\\\\ \r', 'a\\\\\\\u00a0\n'],
    ['a heading', '= a\\\\\\ \r', '= a\\\u00a0\n'],
    ['a list item', '- a\\\\\\ \r', '- a\\\u00a0\n'],
    ['a line of a line block', '::: |\n\\[x](u) a\\\\\\ \r\r\n:::', '::: |\n\\[x](u) a\\\u00a0\n:::\n'],
    ['behind a repaired bracket', '\\[x](u) a\\\\\\ \r', '\\[x](u) a\\\u00a0\n'],
  ])('%s', (_name, source, expected) => {
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable', 'field-unspellable'])
    expect(format(expected)).toBe(expected)
  })

  it('writes a supplied tree that ends in a no-break space', () => {
    const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [
      { type: 'text', value: 'a\\' }, { type: 'non_breaking_space' }] }] }
    const result = writeWithDiagnostics(tree)
    expect(result.source).toBe('a\\\u00a0\n')
    expect(result.diagnostics.map((entry) => entry.path)).toEqual(['/children/0/children/1'])
  })

  it('keeps the key of a caret reference beside the lost space', () => {
    const result = formatWithDiagnostics('^[a\\][\\^b](u)[x](u)[^][]\\ \r')
    expect(result.source).toBe('^[a\\][\\^b](u)[x](u)[^][]\u00a0\n')
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable', 'field-unspellable'])
  })

  it.each([
    ['^[[x][^b](u)]\\ \r', '^[[x][^b](u)]\u00a0\n'],
    ['^[^[\\][\\^b](u)\\ \r', '^\\[^\\[][\\^b](u)\u00a0\n'],
    ['![x](u)\n^ ^[[x][^b](u)]\\ \r', '![x](u)\n^ ^[[x][^b](u)]\u00a0\n'],
    ['^[^[\\][\\^b](u) *a\\ \r\r\nb*', '^\\[^\\[][\\^b](u) *a\u00a0\nb*\n'],
  ])('keeps the notes and links of %j beside the lost space', (source, expected) => {
    const result = formatWithDiagnostics(source)
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable', 'field-unspellable'])
  })

  it.each([
    ['a\r\r\n^[[x][^b](u)]\\ \r', 'a\r\n^[[x][^b](u)]\u00a0\n'],
    ['- ^[[x][^b](u)]\\ \r\r\n- :: a\\ \r', '- ^[[x][^b](u)]\u00a0\n- :: a\u00a0\n'],
  ])('keeps the note of %j where another line loses something too', (source, expected) => {
    expect(formatWithDiagnostics(source).source).toBe(expected)
  })

  it('adds no backslash to a caret link inside a note beside the lost space', () => {
    expect(formatWithDiagnostics('^[[^b](u)]\\ \r').source).toBe('^[[^b](u)]\u00a0\n')
  })

  it.each([
    '^[a\\][^](u)[[^](u)]\n',
    '^[a\\][^](u){_x[_}]\n',
    '^[a\\] [ [^](u)^[c\\][^](u)]\n',
    '^[a\\] [[^][][^][][^][]]\n',
    '^[a\\][^](u)[[^[b]](u)]\n',
    '^[a\\]^[b\\][^](u)[^][^n]]\n\n[^n]: n\n',
    '*[ABC]: ]\n\n^\\[a][\\^ ABC](u)\n',
    '^[a\\] [ ^[b\\][^](u)]]\n',
    '::: \\\n^[a\\][^\n](u)\n:::\n',
    '^[[^[a\\][^](u)]\\]]\n',
    '| \\[x](u)^[a\\][^](u)\\ \r |\n',
  ])('leaves %j as it is', (source) => {
    expect(format(source)).toBe(source)
  })

  it('keeps both backslashes before a space it can spell', () => {
    expect(format('a\\\\\\ b')).toBe('a\\\\\\ b\n')
    expect(format('*a\\\\\\ \r*')).toBe('*a\\\\\\ \r*\n')
  })
})
