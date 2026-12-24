// carve#8653: snippet copies, section headings and CSS comments in the page pass (C2-M-122 to C2-M-124).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const BREAK = '{.page-break}\n***\n'
const NOTE = '<p>x<a href="#_ftn1" name="_ftnref1">[1]</a></p><p style="mso-list:l0 level1 lfo1">'
  + '<span style="mso-list:Ignore">1.</span><a href="#_ftnref1" name="_ftn1">[1]</a> Note.</p>'
  + '<p style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">a.</span>Sub</p>'
const NOTE_SOURCE = 'x[^1]\n\na. Sub\n\n[^1]: [1.]{} Note.\n'

const ROWS: Array<[string, string, string]> = [
  ['a block copy', '<p data-carve-snippet="1:block:$g" style="break-before:page"></p>', `${BREAK}\n{{ $g }}\n`],
  ['a block copy with a break behind', '<p data-carve-snippet="1:block:$g" style="break-after:page"></p>', `{{ $g }}\n\n${BREAK}`],
  ['an inline copy', '<p style="break-before:page"><span data-carve-snippet="1:inline:$g"></span></p>', `${BREAK}\n{{ $g }}\n`],
  ['an unread copy', '<p data-carve-snippet="1:inline:$g" style="break-before:page"></p>', BREAK],
  ['a second copy with one ordinal',
    '<p data-carve-snippet="1:block:$g"></p><p data-carve-snippet="1:block:$g" style="break-before:page"></p>', `{{ $g }}\n\n${BREAK}`],
  ['a section heading', '<section id="s"><h1 style="break-before:page">A</h1></section>', `${BREAK}\n{#s}\n= A\n`],
  ['a section and its heading', '<p style="break-after:page">z</p><section style="break-before:page">'
    + '<h1 style="break-before:page">A</h1></section>', `z\n\n${BREAK}\n= A\n`],
  ['a section with a break on each side', '<section style="break-after:page"><h1 style="break-before:page">A</h1></section><p>b</p>',
    `${BREAK}\n= A\n\n${BREAK}\nb\n`],
  ['a nested section', '<section><h1>A</h1><section><h2 style="break-before:page;break-after:page">B</h2><p>c</p></section></section>',
    `= A\n\n${BREAK}\n== B\n\n${BREAK}\nc\n`],
  ['a section in a quote', '<blockquote><section><h2 style="break-before:page">B</h2></section></blockquote>',
    '> {.page-break}\n> ***\n>\n> == B\n'],
  ['a dropped section heading', '<section><h1 style="break-before:page"></h1><p>a</p></section>',
    ':::\n{.page-break}\n***\n\na\n:::\n'],
  ['a comment', '<p style="color:red;/* font-size:12pt;page-break-before:always; */">a</p>',
    '{style="color:red;/* font-size:12pt;page-break-before:always; */"}\na\n'],
  ['an unclosed comment', '<p style="/* a;break-before:page">a</p>', '{style="/* a;break-before:page"}\na\n'],
  ['comments in a declaration', '<p style="/* it\'s; */break-before/**/:/* ( */page">a</p>', `${BREAK}\na\n`],
  ['a comment opener in a string', '<p style="font-family:\'/*\';break-before:page">a</p>', `${BREAK}\n{style="font-family:'/*'"}\na\n`],
  ['a comment opener in parentheses', '<p style="background:url(/*);break-before:page">a</p>',
    `${BREAK}\n{style=background:url(/*)}\na\n`],
]

describe('carve#8653', () => {
  it.each(ROWS)('%s', (_, html, source) => {
    for (const adapter of ['word', 'google-docs'] as const) {
      expect(importDocument(html, { from: 'html', adapter }).source).toBe(source)
    }
  })

  it('reads a carrier only where the importer does', () => {
    const item = '<p data-carve-snippet="1:block:$g" style="break-before:page;mso-list:l0 level1 lfo1"></p>'
    expect(importDocument(item, { from: 'html', adapter: 'word' }).source).toBe(BREAK)
    const image = '<p>x<img src="u" data-carve-snippet="1:inline:$a"></p>'
      + '<p><span data-carve-snippet="1:inline:$g"></span><br style="break-before:page"></p>'
    expect(importDocument(image, { from: 'html', adapter: 'word' }).source).toBe(`x{{ $a }}\n\n${BREAK}`)
  })

  it('reports nothing for a lifted break', () => {
    const html = '<section id="s"><h1 style="break-before:page">A</h1></section>'
    expect(importDocument(html, { from: 'html', adapter: 'word' }).diagnostics).toEqual([])
  })

  it('reads notes before Word lists with and without a page break', () => {
    const read = (html: string): string => importDocument(html, { from: 'html', adapter: 'word' }).source
    expect(read(NOTE)).toBe(NOTE_SOURCE)
    expect(read(`<p style="break-before:page"></p>${NOTE}`)).toBe(`${BREAK}\n${NOTE_SOURCE}`)
  })
})
