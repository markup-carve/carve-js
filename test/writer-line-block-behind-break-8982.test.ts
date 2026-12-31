// C2-W-088, C2-W-117: a line of a line block that is a bare colon run keeps its escape behind a paragraph that is lost as
// blank lines (carve#8982).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { blocks, documentOf, paragraph } from './support/tree.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const softBreak = (): Inline => ({ type: 'soft_break' })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const lines = (...values: string[]): Block =>
  ({ type: 'line_block', children: values.map((value) => ({ type: 'line', children: [text(value)] })) })

function write(tree: DocumentNode): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const LOSS = 'structure-unspellable /children/0/children/0/children/0'

describe('a line block behind a paragraph of blank lines', () => {
  it('keeps the escape of a colon line in a quote', () => {
    const [source, losses] = write(documentOf(quote(paragraph(softBreak()), lines('a', ':::', 'b'))))
    expect(source).toBe('>\n>\n> ::: |\n> a\n> \\:::\n> b\n> :::\n')
    expect(losses).toEqual([LOSS])
    expect(blocks(source)).toEqual([quote(lines('a', ':::', 'b'))])
  })

  it('keeps the escape of a colon line in a div', () => {
    const [source, losses] = write(documentOf({ type: 'div', children: [paragraph(softBreak()), lines('a', ':::', 'b')] }))
    expect(losses).toEqual([LOSS])
    expect(blocks(source)).toEqual([{ type: 'div', children: [lines('a', ':::', 'b')] }])
  })

  it('keeps the escapes of each colon line and of the line block alone', () => {
    const [source, losses] = write(documentOf(quote(paragraph(softBreak()), lines('a', ':::', 'b', '::::'))))
    expect(losses).toEqual([LOSS])
    expect(blocks(source)).toEqual([quote(lines('a', ':::', 'b', '::::'))])
    expect(write(documentOf(quote(lines('a', ':::', 'b'))))).toEqual(['> ::: |\n> a\n> \\:::\n> b\n> :::\n', []])
  })

  it('keeps the escapes behind two such paragraphs and behind another line block', () => {
    const colons = (): Block => lines(':::', 'b', ':::')
    const [source] = write(documentOf(quote(lines(':::'), paragraph(softBreak()), paragraph(softBreak()), colons())))
    expect(blocks(source)).toEqual([quote(lines(':::'), colons())])
  })

  it('keeps the escape behind a paragraph of one CR', () => {
    const [source, losses] = write(documentOf(quote(paragraph(text('\r')), lines('a', ':::', 'b'))))
    expect(losses).toEqual(['field-unspellable /children/0/children/0/children/0/value'])
    expect(blocks(source)).toEqual([quote(lines('a', ':::', 'b'))])
  })
})
