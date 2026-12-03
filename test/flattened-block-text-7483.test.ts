// carve#7483, carve#7484: the text of a block in a caption or a cell keeps its escapes and all of its parts.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { parse } from '../src/api.ts'
import type { DocumentNode, Node } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/write.ts'

const source = (html: string): string => importDocument(html, { from: 'html' }).source
const figure = (caption: string): string => source(`<figure><img src=i alt=x><figcaption>${caption}</figcaption></figure>`)
const cell = (content: string): string => source(`<table><tr><td>${content}</td></tr></table>`)

// The last column is the text in a cell, where it differs.
const LITERAL: [string, string, string, string?][] = [
  ['a pair in one block', '<ul><li>*a*</li></ul>', '\\*a*'],
  ['a pair across two paragraphs', '<p>*a</p><p>b*</p>', '\\*a b*'],
  ['a code span across two items', '<ul><li>`a</li><li>b`</li></ul>', '\\`a b`', '\\`a b\\`'],
  ['a link across two items', '<ul><li>[a</li><li>b](u)</li></ul>', '\\[a b](u)'],
  ['text beside real markup', '<ul><li><b>a</b></li><li>*b*</li></ul>', '*a* \\*b*'],
  ['text of a code block', '<pre>*a*</pre>', '\\*a*'],
]

const PARTS: [string, string, string][] = [
  ['code', '<pre>x = 1</pre>', 'x = 1'],
  ['lines of code', '<pre>a\n\n  b\n</pre>', 'a b'],
  ['an admonition title', '<aside class="admonition note"><p class="admonition-title">T</p><p>b</p></aside>', 'T b'],
  ['a table caption', '<table><caption>K</caption><tr><td>A</td></tr></table>', 'K A'],
  ['a figure caption', '<figure><img src=j alt=y><figcaption>K</figcaption></figure>', '![y](j) K'],
  ['a code caption', '<figure><pre>x</pre><figcaption>K</figcaption></figure>', 'x K'],
  ['a nested code block', '<ul><li>A<pre>x</pre></li></ul>', 'A x'],
]

describe('carve#7483: literal text of a flattened block', () => {
  it.each(LITERAL)('%s', (_name, html, text, inCell = text) => {
    expect(figure(html)).toBe(`![x](i)\n^ ${text}\n`)
    expect(cell(html)).toBe(`| ${inCell} |\n`)
  })

  it('writes a break in a cell as a space', () => {
    expect(cell('<ul><li>a<em>b<br>c</em></li><li>d<br>e</li></ul>')).toBe('| a{/b c/} d e |\n')
  })
})

describe('carve#7483: what ends a line in a flattened cell', () => {
  it.each<[string, Node, string]>([
    ['a line comment', { type: 'comment', form: 'line', value: 'k' }, ''],
    ['a hard break with attributes', { type: 'hard_break', attrs: { id: 'x' } }, '/attrs'],
  ])('%s is a space and is reported', (_name, node, field) => {
    const paragraph = { type: 'paragraph', children: [{ type: 'text', value: 'a' }, node, { type: 'text', value: 'b' }] }
    const row = { type: 'table_row', children: [{ type: 'table_cell', header: false, children: [paragraph] }] }
    const table = { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [row] }] }
    const written = writeWithDiagnostics({ type: 'document', astVersion: '2.0', children: [table] } as DocumentNode)
    expect(written.source).toBe('| a b |\n')
    const path = '/children/0/children/0/children/0/children/0'
    expect(written.diagnostics.map((entry) => entry.path)).toEqual([path, `${path}/children/0/children/1${field}`])
  })
})

describe('carve#7484: the parts of a flattened block', () => {
  it.each(PARTS)('%s', (_name, html, text) => {
    expect(figure(html)).toBe(`![x](i)\n^ ${text}\n`)
    expect(cell(html)).toBe(`| ${text} |\n`)
  })

  it('writes no caption mark where nothing is left', () => {
    expect(figure('<hr>')).toBe('![x](i)\n')
  })

  it('writes the cells of the ticket', () => {
    expect(source('<table><tr><td><aside class="admonition note"><p class="admonition-title">T</p><p>b</p></aside></td>' +
      '<td><pre>x = 1</pre></td><td><table><caption>K</caption><tr><td>A</td></tr></table></td></tr></table>'))
      .toBe('| T b | x = 1 | K A |\n')
  })

  it('keeps a label and raw content, and leaves the tree as it was', () => {
    const text = (value: string): Node => ({ type: 'text', value })
    const blocks = [
      { type: 'div', groupLabel: '*L*', title: [text('/T/')], children: [{ type: 'paragraph', children: [text('a ')] }] },
      { type: 'raw_block', format: 'html', value: '<i>\n' },
    ]
    const image = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'i', alt: 'x' }],
      caption: { type: 'caption', children: blocks } }
    const document = { type: 'document', astVersion: '2.0', children: [image] } as DocumentNode
    const before = structuredClone(document)
    const written = writeWithDiagnostics(document)
    expect(document).toEqual(before)
    expect(written.source).toBe('![x](i)\n^ \\*L* \\/T/ a `<i>`{=html}\n')
    expect(written.diagnostics.map((entry) => entry.path)).toEqual(['/children/0/caption', '/children/0/caption/children/0',
      '/children/0/caption/children/0/children/0', '/children/0/caption/children/1'])
    expect(parse(written.source).children).toHaveLength(1)
  })
})
