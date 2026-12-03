// carve#7460: C2-W-012 and C2-M-014 keep the content of former blocks apart in inline content.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import type { DocumentNode, Node } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/write.ts'

const source = (html: string): string => importDocument(html, { from: 'html' }).source
const figure = (caption: string): string => source(`<figure><img src=i alt=x><figcaption>${caption}</figcaption></figure>`)
const cell = (content: string): string => source(`<table><tr><td>${content}</td></tr></table>`)

const BLOCKS: [string, string, string][] = [
  ['list', '<ul><li>A</li><li>B</li></ul>', 'A B'],
  ['nested list', '<ul><li>A<ul><li>B</li><li>C</li></ul></li><li>D</li></ul>', 'A B C D'],
  ['quote', '<blockquote><p>A</p><p>B</p></blockquote>', 'A B'],
  ['div', '<div>A<p>B</p>C</div>', 'A B C'],
  ['description list', '<dl><dt>A</dt><dd>B</dd></dl>', 'A B'],
  ['table', '<table><tr><td>A</td><td>B</td></tr><tr><td>C</td></tr></table>', 'A B C'],
  ['strong runs', '<ul><li><b>A</b></li><li><b>B</b></li></ul>', '*A* *B*'],
  ['empty items', '<ul><li></li><li>B</li><li></li><li>C</li></ul>', 'B C'],
  ['rules', '<div><hr><p>A</p><hr><p>B</p></div>', 'A B'],
]

describe('carve#7460: former blocks in inline content', () => {
  it.each(BLOCKS)('%s', (_name, html, text) => {
    expect(figure(html)).toBe(`![x](i)\n^ ${text}\n`)
    expect(cell(html)).toBe(`| ${text} |\n`)
  })

  it('keeps the words of a table caption apart', () => {
    expect(source('<table><caption>Legend<ul><li>A one</li><li>B two</li></ul></caption><tr><td>x</td></tr></table>'))
      .toBe('| x |\n^ Legend A one B two\n')
  })

  it('keeps a braced comment between blocks', () => {
    const text = (value: string): Node => ({ type: 'paragraph', children: [{ type: 'text', value }] })
    const quote = { type: 'block_quote', children: [text('A'), { type: 'comment', form: 'braced', value: 'k' }, text('B')] }
    const image = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'i', alt: 'x' }],
      caption: { type: 'caption', children: [quote] } }
    expect(writeWithDiagnostics({ type: 'document', astVersion: '2.0', children: [image] } as DocumentNode).source)
      .toBe('![x](i)\n^ A {% k %} B\n')
  })

  it.each([
    ['<dl><dt><p>A</p><p>B</p></dt><dd>x</dd></dl>', ':: [A]{} [B]{}\n: x\n'],
    ['<h2>T<div>A</div>U</h2>', '== T [A]{} U\n'],
    ['<h2><p>A</p> <p>B</p></h2>', '== [A]{} [B]{}\n'],
    ['<h2>T<hr>U</h2>', '== T U\n'],
    ['<h2>T<br><p>B</p></h2>', '== T\\\n   [B]{}\n'],
    ['<h2><table><tr><td>A</td><td>B</td></tr></table></h2>', '== [[[[A]{} [B]{}]{}]{}]{}\n'],
    ['<a href=u><div>A</div><div>B</div></a>', '[[A]{} [B]{}](u)\n'],
    ['<a href=u>A<div> B</div></a>', '[A[ B]{}](u)\n'],
    ['<h2><em>A </em><p>B</p></h2>', '== {/A /}[B]{}\n'],
    ['<p>foo<meta itemprop=x>bar</p>', 'foobar\n'],
    ['<p>a<b>b</b>c</p>', 'a{*b*}c\n'],
  ])('%s', (html, expected) => { expect(source(html)).toBe(expected) })
})
