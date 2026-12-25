import { expect, it } from 'vitest'
import { type BlockQuoteNode, type DocumentNode, type ParagraphNode, writeWithDiagnostics } from '../src/index.ts'

type Block = BlockQuoteNode['children'][number]
type Inline = ParagraphNode['children'][number]

const FENCE = 'a\n\n```\n\nb'
const OUTER = 'structure-unspellable /children/0/children/0/children/0'
const INNER = '/children/0/children/1/children'

const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })
const text = (value: string): Inline => ({ type: 'text', value })
const code = (value = 'a\n\nb'): Inline => ({ type: 'code', value })
const quote = (...children: Block[]): BlockQuoteNode => ({ type: 'block_quote', children })

function losses(...children: DocumentNode['children']): string[] {
  return writeWithDiagnostics({ type: 'document', astVersion: '3.0', children }).diagnostics
    .map((entry) => `${entry.code} ${entry.path}`)
}

/** The losses of a quote with a code span and a quote of `children` in it. */
const nested = (...children: Block[]): string[] => losses(quote(paragraph(code()), quote(...children)))

// carve#8770, C2-W-117, C2-W-124: each node that a fence in a code span takes in is reported once, at its own path.
it('reports a thematic break that a code span takes in', () => {
  expect(nested(paragraph(code(FENCE)), { type: 'thematic_break' })).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`, `structure-unspellable ${INNER}/1`,
  ])
})

it('reports the paragraph behind the fence and not the equal one before it', () => {
  expect(nested(paragraph(text('same')), paragraph(code(FENCE)), paragraph(text('same')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/1/children/0`, `structure-unspellable ${INNER}/2`,
  ])
})

it('reports a paragraph that the text of the code span reads back as', () => {
  expect(losses(paragraph(code('a\n\nz\n\n```\n\nb')), paragraph(text('z')))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
  ])
})

it('reports a quote once that is taken in as a whole', () => {
  expect(losses(paragraph(code(FENCE)), quote(paragraph(text('a')), quote(paragraph(text('b')))))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
  ])
})

it('reports no block behind the end of the fence', () => {
  const fence = paragraph(code(FENCE))
  expect(losses(fence, paragraph(text('a')), fence, paragraph(text('a')))).toEqual([
    'structure-unspellable /children/0/children/0', 'structure-unspellable /children/1',
    'structure-unspellable /children/2/children/0',
  ])
})

it('reports no paragraph of two texts that reads back as one', () => {
  expect(nested(paragraph(code()), paragraph(text('a'), text('b')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`,
  ])
})

it('reports the text with a line feed and not its paragraph', () => {
  expect(nested(paragraph(code()), paragraph(text('a\nb')))).toEqual([
    OUTER, `structure-unspellable ${INNER}/0/children/0`, `field-unspellable ${INNER}/1/children/0/value`,
  ])
})

it('reports each code span and not the mark around it', () => {
  const strong = (): Inline => ({ type: 'strong', children: [code()] })
  expect(losses(paragraph(strong(), text(' x '), strong()))).toEqual([OUTER, '/children/0/children/2/children/0']
    .map((path) => path.replace(/^\//, 'structure-unspellable /')))
})

it('reports a block that is taken in beside a code span in a title, which stands on one line', () => {
  const div: Block = { type: 'div', title: [text('t '), code()], children: [paragraph(text('a'))] }
  expect(losses(div, paragraph(code(FENCE)), paragraph(text('b')))).toEqual(expect.arrayContaining([
    'structure-unspellable /children/1/children/0', 'structure-unspellable /children/2',
  ]))
})
