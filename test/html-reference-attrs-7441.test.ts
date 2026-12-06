import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { render } from '../src/index.ts'

const codes = (html: string): string[] => importDocument(html, { from: 'html' }).diagnostics.map(({ code }) => code)
const source = (html: string): string => importDocument(html, { from: 'html' }).source

describe('definition attributes carrier (carve#7441)', () => {
  it('C2-H-224: a reference names the attributes of its definition under roundtrip', () => {
    expect(render('[a] and [b][a]{#i k=2}\n\n{.c k=1}\n[a]: /u', { roundtrip: true })).toBe(
      '<p><a href="/u" data-carve-ref="a" data-carve-ref-shortcut data-carve-ref-attrs="{.c k=1}" class="c" k="1">a</a> and ' +
      '<a href="/u" data-carve-ref="a" data-carve-ref-attrs="{.c k=1}" id="i" class="c" k="2">b</a></p>')
  })

  it('C2-H-224: no carrier without roundtrip or without definition attributes', () => {
    expect(render('[a]\n\n{.c}\n[a]: /u')).toBe('<p><a href="/u" class="c">a</a></p>')
    expect(render('[a]\n\n[a]: /u', { roundtrip: true })).toBe('<p><a href="/u" data-carve-ref="a" data-carve-ref-shortcut>a</a></p>')
  })

  it.each([
    ['[a]: /url\n  "Title"\n  {.c}\n\nSee [a].\n'],
    ['[a] and [b][a]{#i .d k=2}\n\n{.c k=1}\n[a]: /u\n'],
    ['![a] x ![b][a]{:fr}\n\n{#d .c :de k="v w"}\n[a]: /i.png\n'],
    ['[a][]\n\n{.c .d}\n[a]: /u\n'],
  ])('C2-H-225, C2-H-188: unchanged round-trip HTML gives back the source tree: %j', (input) => {
    const result = importDocument(render(input, { roundtrip: true }), { from: 'html' })
    expect(result.diagnostics).toEqual([])
    expect(render(result.source, { roundtrip: true })).toBe(render(input, { roundtrip: true }))
  })

  it('C2-H-225: the shortcut use whose definition carries a class keeps its form', () => {
    expect(source('<p>See <a href="/url" title="Title" data-carve-ref="a" data-carve-ref-shortcut data-carve-ref-attrs="{.c}" class="c">a</a>.</p>'))
      .toBe('See [a].\n\n{.c}\n[a]: /url "Title"\n')
  })

  it('C2-H-185: without the carrier an attribute that makes the shortcut a span leaves a full reference', () => {
    const html = '<p>x <a href="/u" data-carve-ref="b" data-carve-ref-shortcut="" id="r">b</a></p>'
    expect(source(html)).toBe('x [b][b]{#r}\n\n[b]: /u\n')
    expect(codes(html)).toEqual(['import-carrier-ignored'])
  })

  it.each([
    ['no attribute block', '<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{.c" class="c">x</a></p>', '[x][b]{.c}\n\n[b]: /u\n'],
    ['an empty block', '<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{}" class="c">x</a></p>', '[x][b]{.c}\n\n[b]: /u\n'],
    ['classes not at the front', '<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{.c}" class="d c">x</a></p>', '[x][b]{.d .c}\n\n[b]: /u\n'],
    ['no id where the value has one', '<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{#d}">x</a></p>', '[x][b]\n\n[b]: /u\n'],
    ['no lang where the value has one', '<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{:de}">x</a></p>', '[x][b]\n\n[b]: /u\n'],
  ])('C2-H-186: the carrier is ignored for %s', (_, html, expected) => {
    expect(source(html)).toBe(expected)
    expect(codes(html)).toEqual(['import-carrier-ignored'])
  })

  it('C2-H-192: a later element with another value, or after a first element without one, is read without it', () => {
    expect(source('<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{.c}" class="c">x</a> ' +
      '<a href="/u" data-carve-ref="b" data-carve-ref-attrs="{.d}" class="d">y</a></p>')).toBe('[x][b] [y][b]{.d}\n\n{.c}\n[b]: /u\n')
    expect(source('<p><a href="/u" data-carve-ref="b">x</a> <a href="/u" data-carve-ref="b" data-carve-ref-attrs="{.c}" class="c">y</a></p>'))
      .toBe('[x][b] [y][b]{.c}\n\n[b]: /u\n')
  })

  it('C2-H-225: a key of the carrier the element does not hold is not given to the definition', () => {
    expect(source('<p><a href="/u" data-carve-ref="b" data-carve-ref-attrs="{k=1 m=2}" m="2">x</a></p>')).toBe('[x][b]\n\n{m=2}\n[b]: /u\n')
  })

  it('C2-H-225: a key the first element does not hold stays on a later element that does', () => {
    expect(source(render('![a][r] [x][r]\n\n{alt=foo}\n[r]: /u', { roundtrip: true }))).toBe('![a][r] [x][r]{alt=foo}\n\n[r]: /u\n')
  })

  it('C2-H-225: where no definition is rebuilt the carrier attributes stay on the reference', () => {
    expect(source('<p><a data-carve-ref="b" data-carve-ref-attrs="{.c}" class="c d">x</a></p>')).toBe('[x][b]{.c .d}\n')
    const html = render('[Intro][]\n\n{.c}\n[Intro]: #intro\n\n{#intro}\n# Intro', { roundtrip: true })
    expect(source(html)).toBe('[Intro][]{.c}\n\n{#intro}\n= Intro\n')
  })

  it('C2-H-225: a key no label spells keeps the carrier attributes on its inline link', () => {
    expect(source('<p><a href="/u" data-carve-ref="a[b" data-carve-ref-attrs="{.c}" class="c">x</a></p>')).toBe('[x](/u){.c}\n')
  })

  it('C2-H-225: copies of a reference split at line ends keep the carrier attributes', () => {
    expect(source('<div class="line-block" data-carve-line-block><p><a href="#intro" data-carve-ref="intro" ' +
      'data-carve-ref-attrs="{.c}" class="c">x<br>y</a></p></div><section data-carve-explicit-id id="intro"><h1>intro</h1></section>'))
      .toBe('::: |\n[x][intro]{.c}\n[y][intro]{.c}\n:::\n\n{#intro}\n= intro\n')
  })

  it.each([
    ['<p><a href="/u" data-carve-ref-attrs="{.c}" class="c">x</a></p>', '[x](/u){.c}\n'],
    ['<p><a href="https://e.org" data-carve-autolink data-carve-ref-attrs="{.c}">https://e.org</a></p>', '<https://e.org>\n'],
  ])('C2-H-186: the carrier on an element that is no reference is reported: %s', (html, expected) => {
    expect(source(html)).toBe(expected)
    expect(codes(html)).toEqual(['import-carrier-ignored'])
  })

  it('C2-H-195 row 14: an attribute the reference and its definition both give comes back on the definition', () => {
    expect(source(render('[x][r]{k=1}\n\n{k=1}\n[r]: /u', { roundtrip: true }))).toBe('[x][r]\n\n{k=1}\n[r]: /u\n')
  })
})
