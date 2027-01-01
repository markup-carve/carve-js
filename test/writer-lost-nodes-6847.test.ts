// No loss is silent, and each one stands at the node that did not read back (C2-W-117, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a\n\nb' }
const mark = (type: 'strong' | 'emphasis', ...children: Inline[]): Inline => ({ type, children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })

const NODE = 'structure-unspellable /children/'
const FIELD = 'field-unspellable /children/'

function written(...children: Block[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a node whose source holds a blank line', () => {
  it.each<[string, Inline, string, string[]]>([
    ['a raw inline', raw, '`a\n\nb`{=html}', ['']],
    ['a symbol', { type: 'symbol', name: 'a\n\nb' }, ':a\n\nb:', ['']],
    ['an image with the line in its alt text', { type: 'image', src: 'u', alt: 'a\n\nb' }, '![a\n\nb](u)', ['']],
    ['an image with the line in its target', { type: 'image', src: 'a\n\nb', alt: 'x' }, '![x](a\n\nb)', ['']],
    ['a link', { type: 'link', href: 'a\n\nb', children: [text('q')] }, '[q](a\n\nb)', ['']],
    ['a mark around two soft breaks', mark('strong', text('a'), soft, soft, text('b')), '*a\n\nb*', ['/children/2']],
    ['a mark around such a mark', mark('emphasis', mark('strong', text('a'), soft, soft, text('b'))), '/*a\n\nb*/',
      ['/children/0/children/2']],
  ])('is reported, and its block is not: %s', (_, node, source, places) => {
    expect(written(quote(paragraph(text('x '), node)))).toEqual([`> x ${source}`.replaceAll('\n\n', '\n>\n> ') + '\n',
      places.map((place) => `${NODE}0/children/0/children/1${place}`)])
  })

  it('keeps the escapes of the text behind it', () => {
    expect(written(paragraph(raw, text(' *x*')))[0]).toBe('`a\n\nb`{=html} \\*x*\n')
  })

  it('is reported in a term', () => {
    expect(written({ type: 'definition_list', children: [{ type: 'definition_term', children: [raw] }] } as Block)[1])
      .toContain(`${NODE}0/children/0/children/0`)
  })

  it('leaves the nodes beside it without a report', () => {
    expect(written(paragraph(mark('emphasis', text('a')), raw, mark('strong', text('b')), text(' c')))[1])
      .toEqual([`${NODE}0/children/1`])
  })
})

it('names a text behind a blank line that reads back as a mark', () => {
  const [source, reports] = written(paragraph(text('a\n\nb'), text(' <===> ')), paragraph(text('c')))
  expect(reports).toEqual(source.includes('\\<') ? [`${FIELD}0/children/0/value`]
    : [`${FIELD}0/children/0/value`, `${FIELD}0/children/1/value`])
})
