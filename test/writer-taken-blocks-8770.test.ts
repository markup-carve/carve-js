import { expect, it } from 'vitest'
import { type BlockQuoteNode, type DocumentNode, type ParagraphNode, writeWithDiagnostics } from '../src/index.ts'

type Block = BlockQuoteNode['children'][number]
type Inline = ParagraphNode['children'][number]

const FENCE = 'a\n\n```\n\nb'
const OUTER = 'structure-unspellable /children/0/children/0/children/0'
const INNER = '/children/0/children/1/children'

const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })
const text = (value: string): Inline => ({ type: 'text', value })
// A blank line ends a math span. In a math span it is written as spaces (carve#8806).
const math = (value = 'a\n\nb'): Inline => ({ type: 'math', display: false, value })
const quote = (...children: Block[]): BlockQuoteNode => ({ type: 'block_quote', children })

function losses(...children: DocumentNode['children']): string[] {
  return writeWithDiagnostics({ type: 'document', astVersion: '3.0', children }).diagnostics
    .map((entry) => `${entry.code} ${entry.path}`)
}

/** The losses of a quote with a math span and a quote of `children` in it. */
const nested = (...children: Block[]): string[] => losses(quote(paragraph(math()), quote(...children)))

// carve#8770, C2-W-117, C2-W-124: each node that a fence in a math span takes in is reported once, at its own path.
it('reports a thematic break that a math span takes in', () => {
  expect(nested(paragraph(math(FENCE)), { type: 'thematic_break' })).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`, `structure-unspellable ${INNER}/1`,
  ])
})

it('reports the paragraph behind the fence and not the equal one before it', () => {
  expect(nested(paragraph(text('same')), paragraph(math(FENCE)), paragraph(text('same')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/1/children/0`, `structure-unspellable ${INNER}/2`,
  ])
})

it('reports a paragraph that the text of the math span reads back as', () => {
  expect(losses(paragraph(math('a\n\nz\n\n```\n\nb')), paragraph(text('z')))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
  ])
})

it('reports a quote once that is taken in as a whole', () => {
  expect(losses(paragraph(math(FENCE)), quote(paragraph(text('a')), quote(paragraph(text('b')))))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
  ])
})

it('reports no block behind the end of the fence', () => {
  const fence = paragraph(math(FENCE))
  expect(losses(fence, paragraph(text('a')), fence, paragraph(text('a')))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
    'structure-unspellable /children/2/children/0',
  ])
})

it('reports no paragraph of two texts that reads back as one', () => {
  expect(nested(paragraph(math()), paragraph(text('a'), text('b')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`,
  ])
})

it('reports the text with a line feed and not its paragraph', () => {
  expect(nested(paragraph(math()), paragraph(text('a\nb')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`, `field-unspellable ${INNER}/1/children/0/value`,
  ])
})

it('reports each math span and not the mark around it', () => {
  const strong = (): Inline => ({ type: 'strong', children: [math()] })
  expect(losses(paragraph(strong(), text(' x '), strong()))).toEqual([OUTER, '/children/0/children/2/children/0']
    .map((path) => path.replace(/^\//, 'structure-unspellable /')))
})

it('reports a block that is taken in beside a math span in a title, which stands on one line', () => {
  const div: Block = { type: 'div', title: [text('t '), math()], children: [paragraph(text('a'))] }
  expect(losses(div, paragraph(math(FENCE)), paragraph(text('b')))).toEqual(expect.arrayContaining([
    'structure-unspellable /children/1/children/0', 'structure-unspellable /children/2',
  ]))
})

it('reports a line of a line block that a math span takes in', () => {
  const lines: Block = { type: 'line_block', children: [
    { type: 'line', children: [math()] }, { type: 'line', children: [text('second')] },
  ] }
  expect(losses(paragraph(math(FENCE)), lines)).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1/children/0/children/0',
    'structure-unspellable /children/1/children/1',
  ])
})

it('reports the fields and the line feeds that a lost block loses by itself', () => {
  const caption = { type: 'caption' as const, children: [paragraph(text('x\ny'))] }
  expect(losses(paragraph(math(FENCE)), { type: 'heading', level: 7, children: [text('h')] })).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1', 'field-unspellable /children/1/level',
  ])
  expect(losses(paragraph(math(FENCE)), { ...quote(paragraph(text('q'))), caption })).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
    'field-unspellable /children/1/caption/children/0/children/0/value',
  ])
})

it('finds the blocks beside one that gives no block or two', () => {
  const breaks = paragraph({ type: 'soft_break' }, { type: 'soft_break' })
  expect(losses(paragraph(text('')), paragraph(text('same')), paragraph(math()), breaks)).not.toContain(
    'structure-unspellable /children/1')
  expect(losses(breaks, quote(paragraph(math(FENCE)), paragraph(text('hi'))))).toContain(
    'structure-unspellable /children/1/children/1')
})

it('reports no long paragraph that reads back without its first blank', () => {
  expect(losses(paragraph(text(` ${'a'.repeat(256)}`)), paragraph(math()))).toEqual([
    'field-unspellable /children/0/children/0/value', 'structure-unspellable /children/1/children/0',
  ])
})

it('counts no line for a math span in a short caption, which is not written', () => {
  const caption = { type: 'caption' as const, short: [math()], children: [paragraph(text('c'))] }
  const figure: Block = { type: 'figure_group', children: [paragraph(text('f'))], caption }
  expect(losses(figure, paragraph(math(FENCE)), paragraph(text('b')))).toContain('structure-unspellable /children/2')
})

it('finds the blocks of a list that an empty paragraph splits', () => {
  const item = (...children: Block[]) => ({ type: 'list_item' as const, children })
  const list: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
    children: [item(paragraph(text('one')), paragraph(text(''))), item(paragraph(text('two')))] }
  expect(losses(quote(list), paragraph(math(FENCE)), quote(list))).toContain(
    'structure-unspellable /children/2/children/0/children/0/children/0')
})

it('keeps the loss of another math span and the blocks that a fence takes in beside it', () => {
  const broken = paragraph({ type: 'code', value: 'x \ny' })
  expect(losses(broken, paragraph(math(FENCE)), paragraph(text('same')))).toEqual([
    'field-unspellable /children/0/children/0/value', 'structure-unspellable /children/1/children/0',
    'structure-unspellable /children/2',
  ])
})
