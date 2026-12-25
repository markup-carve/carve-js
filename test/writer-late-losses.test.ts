import { describe, expect, it } from 'vitest'
import { importDocument, parse, writeWithDiagnostics } from '../public/index.ts'
import type { Block, DocumentNode, Inline, LineNode } from '../src/ast.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const document = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const broken = (): Inline => ({ type: 'emphasis', children: [text('a'), { type: 'soft_break' }, text('b')] })
const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a\n\nb' }

function written(tree: DocumentNode): { source: string, losses: string[] } {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return { source, losses: diagnostics.map(({ path }) => path ?? '') }
}

describe('text behind a node whose value holds a blank line', () => {
  it.each<[string, Inline, string]>([
    ['raw inline', raw, '`a\n\nb`{=html}'],
    ['formula', { type: 'math', display: false, value: 'a\n\nb' }, '$`a\n\nb`'],
    ['braced comment', { type: 'comment', form: 'braced', value: 'a\n\nb' }, '{% a\n\nb %}'],
  ])('keeps its escapes behind a %s', (_name, node, start) => {
    const { source, losses } = written(document(paragraph(node, text(' *x* [c](d)'))))
    expect([source, losses]).toEqual([`${start} \\*x* \\[c](d)\n`, ['/children/0/children/0']])
    expect(JSON.stringify(parse(source))).not.toMatch(/"type":"(?:strong|link)"/)
  })

  it.each([
    ['<p><!--a\n\nb--> *x* [c](d)</p>', '`<!--a\n\nb-->`{=html} \\*x* \\[c](d)\n'],
    ['<p><span class="math inline">\\(a\n\nb\\)</span> *x*</p>', '$`a\n\nb` \\*x*\n'],
  ])('keeps them in the import of %j', (html, source) => {
    expect(importDocument(html, { from: 'html', rawHtml: true }).source).toBe(source)
  })

  it('keeps them behind a node inside a mark, and in a quote', () => {
    const marked = paragraph({ type: 'strong', children: [raw] }, text(' /x/'))
    expect(written(document(marked)).source).toBe('{*`a\n\nb`{=html}*} \\/x/\n')
    expect(written(document({ type: 'block_quote', children: [paragraph(raw, text(' *x*'))] })).source).toBe('> `a\n>\n> b`{=html} \\*x*\n')
  })

  it.each<[string, Inline[], string]>([
    ['in front of it too', [text('*x*'), raw, text(' *y*')], '\\*x*`a\n\nb`{=html} \\*y*\n'],
    ['between two', [raw, text(' *x* '), raw, text(' *y*')],
      '`a\n\nb`{=html} \\*x* `a\n\nb`{=html} \\*y*\n'],
    ['on the next line', [raw, text(' *x*'), { type: 'soft_break' }, text('*y*')],
      '`a\n\nb`{=html} \\*x*\n\\*y*\n'],
    ['in its link', [{ type: 'link', href: 'u', children: [raw, text(' *x*')] }, text(' /z/')],
      '[`a\n\nb`{=html} \\*x*](u) \\/z/\n'],
  ])('keeps them %s', (_name, nodes, source) => {
    expect(written(document(paragraph(...nodes))).source).toBe(source)
  })
})

describe('a table cell that starts with a blank', () => {
  const table = (...children: Inline[]): DocumentNode => document({
    type: 'table', columns: [{ type: 'table_column' }, { type: 'table_column' }],
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
      { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] },
      { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [{ type: 'image', src: 'i.png', alt: 'i' }] }] },
    ] }] }],
  })

  it.each([[[text(' b'), text(' *c*')]], [[text(' b *c*')]]])('keeps the escapes behind the blank', (children) => {
    expect(written(table(...children)).source).toBe('|  b \\*c* | ![i](i.png) |\n')
  })
})

describe('a mark over the end of a line of a line block', () => {
  const lines = (...children: Inline[][]): DocumentNode =>
    document({ type: 'line_block', children: children.map((nodes): LineNode => ({ type: 'line', children: nodes })) })

  it('leaves the loss of an image on another line reported', () => {
    expect(written(lines([{ type: 'image', src: 'a\nb', alt: 'x' }], [broken()])).losses).toEqual([
      '/children/0/children/0/children/0', '/children/0/children/1/children/0', '/children/0/children/1/children/0/children/1',
    ])
  })

  it('leaves the loss of a link on its own line reported, and names no node that reads back', () => {
    const link: Inline = { type: 'link', href: 'u', children: [{ type: 'inline_footnote', children: [text('x')] }] }
    expect(written(lines([link, text(' q '), broken()])).losses).toEqual([
      '/children/0/children/0/children/0', '/children/0/children/0/children/2', '/children/0/children/0/children/2/children/1',
    ])
    expect(written(lines([{ type: 'code', value: 'c' }, text(' q '), broken()])).losses).toEqual([
      '/children/0/children/0/children/2', '/children/0/children/0/children/2/children/1',
    ])
  })
})

describe('a no-break space that a line comment takes', () => {
  it('is reported once', () => {
    const tree = document(paragraph({ type: 'comment', form: 'line', value: 'c' }, { type: 'non_breaking_space' }))
    expect(written(tree).losses).toEqual(['/children/0/children/0', '/children/0/children/1'])
  })
})
