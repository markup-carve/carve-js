// C2-W-117: a soft break that no source gives back has a report, also where the comparison with the parse stops in front of it
// (carve#8971, carve#8736).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, ParagraphNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft = (): Inline => ({ type: 'soft_break' })
const hard = (): Inline => ({ type: 'hard_break' })
const ruby = (): Inline => ({ type: 'ruby', pairs: [] })
const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const section = (...children: Block[]): Block => ({ type: 'section', children })
const table = (...children: ParagraphNode[]): Block => ({
  type: 'table', columns: [{ type: 'table_column' }], caption: { type: 'caption', children },
  children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
    { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [text('a')] }] }] }] }],
})
const split = (): ParagraphNode => paragraph(text('a'), soft(), text(''), soft(), text('b'))

/** The source, and the path of each loss without `children`. */
function write(...children: Block[]): [string, string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

describe('a soft break without a source', () => {
  it('is reported at the end of a caption that reads back as a paragraph', () => {
    const lost = (): ParagraphNode => paragraph(soft(), ruby(), soft(), text('b'), soft())
    const source = '| a |\n^\n  b\n'
    expect(write(section(table(lost())))).toEqual([source, ['/0', '/0/0/caption', '/0/0/caption/0/0', '/0/0/caption/0/1', '/0/0/caption/0/4']])
    expect(write(table(lost()))).toEqual([source, ['', '/0/caption', '/0/caption/0/0', '/0/caption/0/1', '/0/caption/0/4']])
  })

  it('is reported where it splits a paragraph behind paragraphs of blank lines', () => {
    expect(write(quote(paragraph(soft()), paragraph(soft()), split())))
      .toEqual(['>\n>\n>\n>\n> a\n>\n> b\n', ['/0/0/0', '/0/1/0', '/0/2/2', '/0/2/3']])
  })

  it('is reported where it splits a paragraph of a section', () => {
    expect(write(section(split()))).toEqual(['a\n\nb\n', ['/0', '/0/0/3']])
    expect(write(quote(section(split())))[1]).toContain('/0/0/0/3')
  })

  it('is reported behind a hard break and an empty text', () => {
    expect(write(paragraph(text('a'), hard(), text(''), soft(), text('b')))).toEqual(['a\\\n\nb\n', ['/0/2', '/0/3']])
  })

  it('is reported in front of the content where nothing there has a report', () => {
    expect(write(quote(paragraph(soft()), paragraph(soft()), paragraph(text(''), soft(), text('b'))))[1])
      .toEqual(['/0/0/0', '/0/1/0', '/0/2/0/value', '/0/2/1'])
    expect(write(paragraph(text(''), soft(), text('b')))[1]).toEqual(['/0/0'])
  })

  it('is reported at the end of a leaf of a section or a document that is lost', () => {
    const heading: Block = { type: 'heading', level: 1, children: [text('a'), soft()] }
    expect(write(paragraph(text('b')), section(heading))).toEqual(['b\n\n= a\n', ['/1', '/1/0/1']])
  })
})

describe('a soft break beside a node that writes nothing', () => {
  it('is reported behind a ruby without pairs, and in front of one at the end', () => {
    expect(write(section(paragraph(text('a'), soft(), ruby(), soft(), text('b'))))).toEqual(['a\n\nb\n', ['/0', '/0/0/2', '/0/0/3']])
    const heading: Block = { type: 'heading', level: 1, children: [text('a'), soft(), ruby()] }
    expect(write(section(heading))).toEqual(['= a\n', ['/0', '/0/0/1', '/0/0/2']])
  })

  it('is reported at the end of the last block of a caption that writes text', () => {
    expect(write(table(paragraph(text('b'), soft()), paragraph(soft()))))
      .toEqual(['| a |\n^ b\n', ['/0/caption', '/0/caption/0/1', '/0/caption/1/0']])
  })

  it('is reported in a paragraph of a caption that is lost itself', () => {
    const caption = { type: 'caption' as const, children: [quote(paragraph(text('b'), soft())) as unknown as ParagraphNode] }
    expect(write({ type: 'code_block', value: 'c', caption })[1]).toContain('/0/caption/0/0/1')
  })

  it('is reported as beside an empty one', () => {
    const heading: Block = { type: 'heading', level: 1, children: [text('a'), soft(), text(' ')] }
    expect(write(section(heading))).toEqual(['= a\n', ['/0', '/0/0/1']])
    expect(write(section(paragraph(text('a'), soft(), text(' \t'), soft(), text('b'))))).toEqual(['a\n\nb\n', ['/0', '/0/0/3']])
  })
})

describe('a soft break that is not written', () => {
  it('has no report of its own in the metadata', () => {
    const abstract = [paragraph(text('a'), soft())]
    const document: DocumentNode = { type: 'document', astVersion: '3.0', metadata: { abstract }, children: [paragraph(text('b'), soft())] }
    expect(writeWithDiagnostics(document).diagnostics.map(({ path }) => path)).toEqual(['/metadata/abstract', '/children/0/children/1'])
  })
})

describe('a soft break that the source holds', () => {
  it('has no report in front of the caption of an image in a caption', () => {
    const image: ParagraphNode = { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'a', alt: 'a' }, soft()],
      caption: { type: 'caption', children: [paragraph(text('b'))] } }
    const [source, reports] = write(table(image))
    expect(source).toBe('| a |\n^ ![a](a)\n  b\n')
    expect(reports).not.toContain('/0/caption/0/1')
  })

  it('has no report between two blocks of a quote in a caption', () => {
    const blocks = quote(paragraph(text('a'), soft()), paragraph(text('b'))) as unknown as ParagraphNode
    const [source, reports] = write(table(blocks))
    expect(source).toBe('| a |\n^ a\n  b\n')
    expect(reports).not.toContain('/0/caption/0/0/1')
  })

  it('has no report where it stands between two texts', () => {
    expect(write(section(paragraph(text('a'), soft(), text('b'))))).toEqual(['a\nb\n', ['/0']])
  })

  it('has no report where it ends the line between two blocks of a caption', () => {
    expect(write(table(paragraph(text('b'), soft()), paragraph(text('c'))))).toEqual(['| a |\n^ b\n  c\n', ['/0/caption']])
  })

  it('has no report behind the sign of a caption that reads back as a paragraph', () => {
    const [source, reports] = write(table(paragraph(text(''), soft(), text('b'))))
    expect(source).toBe('| a |\n^\n  b\n')
    expect(reports).not.toContain('/0/caption/0/1')
  })
})
