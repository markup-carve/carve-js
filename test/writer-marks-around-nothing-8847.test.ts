// C2-W-117: a pair, a heading or a caption around an extension that writes nothing is left out and reported (carve#8847,
// carve-php#7899).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, FootnoteNode, Inline, InlineExtensionNode, ListNode } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

const EXTENSIONS = [{ name: 'x.y', version: '1', required: false, slots: [] }]
const text = (value: string): Inline => ({ type: 'text', value })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 2, children })
const a = paragraph(text('a'))
const b = paragraph(text('b'))

/** The source, which `fmt` keeps, and the paths of the lost nodes without `children`. */
function write(...children: DocumentNode['children']): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: usedExtensions(EXTENSIONS, children), children }
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(format(source)).toBe(source)
  expect(new Set(diagnostics.map(({ code }) => code))).toEqual(new Set(['structure-unspellable']))
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

const extension = (...fallback: Inline[]): InlineExtensionNode =>
  ({ type: 'inline_extension', name: 'x.y', version: '1', children: [], fallback })
/** The source `:kbd[a]]` does not read back. */
const refused = (...fallback: Inline[]): InlineExtensionNode =>
  ({ ...extension(...fallback), source: { form: 'inline', name: 'kbd', body: 'a]' } })

/** Each extension that writes nothing, with the lost nodes in it. */
const NOTHING: [string, Inline, string[]][] = [
  ['without a source', extension(), []],
  ['with a source that does not read back', refused(), []],
  ['around an empty text', extension(text('')), []],
  ['around empty small caps', extension(caps()), ['/fallback/0']],
  ['with a source that does not read back, around empty small caps', refused(caps()), ['/fallback/0']],
]
const PAIRS = ['strong', 'emphasis', 'underline', 'highlight', 'superscript', 'subscript', 'insert', 'delete'] as const

describe.each(NOTHING)('an extension %s', (_, nothing, inside) => {
  const at = (path: string): string[] => [path, ...inside.map((below) => path + below)]

  it.each(PAIRS)('takes the %s around it out', (type) => {
    const pair = { type, children: [nothing] } as Inline
    expect(write(paragraph(text('a '), pair, text(' b')))).toEqual(['a  b\n', ['/0/1', ...at('/0/1/0')]])
  })

  it('takes two pairs around it out', () => {
    const pair: Inline = { type: 'strong', children: [{ type: 'emphasis', children: [nothing] }] }
    expect(write(paragraph(text('a'), pair))).toEqual(['a\n', ['/0/1', ...at('/0/1/0/0')]])
  })

  it('takes a heading out', () => {
    expect(write(a, heading(nothing), b)).toEqual(['a\n\nb\n', ['/1', ...at('/1/0')]])
  })

  it('takes a caption out', () => {
    const image: Block = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'u', alt: 'x' }],
      caption: { type: 'caption', children: [paragraph(nothing)] } }
    expect(write(image)[0]).toBe('![x](u)\n')
    expect(write(image)[1]).toEqual(expect.arrayContaining(['/0/caption', '/0/caption/0/0']))
  })

  it('leaves an item with an empty comment for a pair', () => {
    const list: ListNode = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children: [paragraph({ type: 'emphasis', children: [nothing] })] }] }
    expect(write(list)).toEqual(['- %%\n', ['/0/0', '/0/0/0/0', ...at('/0/0/0/0/0')]])
  })

  // The marker of a footnote alone reads back as a paragraph.
  it.each([['alone', false], ['in a pair', true]])('loses a footnote that holds it %s', (_, inPair) => {
    const reference: Inline = { type: 'footnote_ref', key: 'n', namespace: 'footnote' }
    const content: Inline = inPair ? { type: 'strong', children: [nothing] } : nothing
    const note: FootnoteNode = { type: 'footnote', key: 'n', namespace: 'footnote', children: [paragraph(content)] }
    const lost = inPair ? ['/1', '/1/0/0', ...at('/1/0/0/0')] : ['/1', ...at('/1/0/0')]
    expect(write(paragraph(text('a'), reference), note)).toEqual(['a[^n]\n\n[^n]:\n', lost])
  })

  it('takes a pair around it out in front of the content of a footnote', () => {
    const reference: Inline = { type: 'footnote_ref', key: 'n', namespace: 'footnote' }
    const note: FootnoteNode = { type: 'footnote', key: 'n', namespace: 'footnote',
      children: [paragraph({ type: 'strong', children: [nothing] }), b] }
    expect(write(paragraph(text('a'), reference), note)).toEqual(['a[^n]\n\n[^n]: b\n', ['/1/0', '/1/0/0', ...at('/1/0/0/0')]])
  })

  it('loses no paragraph behind it in a quote', () => {
    const quote: Block = { type: 'block_quote', children: [paragraph({ type: 'strong', children: [nothing] }), b] }
    const { diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', extensions: EXTENSIONS, children: [quote] })
    expect(diagnostics.map(({ path }) => path!.replaceAll('/children', ''))).toEqual(['/0/0/0', ...at('/0/0/0/0')])
  })

  it('keeps a pair of the same kind behind the one around it', () => {
    const pair: Inline = { type: 'strong', children: [nothing] }
    expect(write(paragraph(pair, { type: 'strong', children: [text('r')] }))).toEqual(['*r*\n', ['/0/0', ...at('/0/0/0')]])
  })

  it('leaves a term with an empty comment, whose loss covers it', () => {
    const list = { type: 'definition_list', children: [
      { type: 'definition_term', children: [{ type: 'emphasis', children: [nothing] }] },
      { type: 'definition_description', children: [a] },
    ] } as Block
    expect(write(list)).toEqual([':: %%\n: a\n', ['/0/0']])
  })
})

describe('a heading of blanks beside a node that writes nothing', () => {
  it.each([
    ['small caps behind a blank', [text(' '), caps()], ['/1']],
    ['small caps between two blanks', [text(' '), caps(), text(' ')], ['/1']],
    ['an extension behind a blank', [text(' '), extension()], ['/1', '/1/1']],
  ] satisfies [string, Inline[], string[]][])('takes the heading out: %s', (_, content, losses) => {
    expect(write(a, heading(...content), b)).toEqual(['a\n\nb\n', losses])
  })
})
