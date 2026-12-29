// C2-W-117: a caption behind another lost block of its container has the reports that it has at the top level (carve-js#7044).
import { describe, expect, it } from 'vitest'
import type { Block, CaptionNode, DocumentNode, Inline, ParagraphNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft = (): Inline => ({ type: 'soft_break' })
const ruby = (): Inline => ({ type: 'ruby', pairs: [] })
const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })
const named = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', attrs: { id: 'x' }, children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const caption = (...children: ParagraphNode[]): CaptionNode => ({ type: 'caption', children })
const table = (...children: ParagraphNode[]): Block => ({
  type: 'table', columns: [{ type: 'table_column' }], caption: caption(...children),
  children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
    { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [text('a')] }] }] }] }],
})
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const div = (...children: Block[]): Block => ({ type: 'div', children })
const section = (...children: Block[]): Block => ({ type: 'section', children })
const item = (...children: Block[]): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children }] })
const note = (...children: Block[]): Top => ({ type: 'footnote', namespace: 'footnote', key: 'n', children })

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

/** The reports of the block at `path` and below, from there on. */
const below = (reports: readonly string[], path: string): string[] =>
  reports.filter((report) => `${report}/`.includes(` ${path}/`)).map((report) => report.replace(path, ''))

const LOST: Record<string, () => Block> = {
  'a heading of an empty ruby': () => heading(ruby()),
  'a heading of a CR': () => heading(text('\r')),
  'a paragraph of an empty ruby': () => paragraph(ruby()),
  'a paragraph without content': () => paragraph(),
  'a paragraph that a blank line splits': () => paragraph(text('a\n\nb')),
  'a paragraph behind a soft break': () => paragraph(soft(), text('w')),
  'a section': () => section(paragraph(text('w'))),
}

const HOLDERS: [string, (...children: Block[]) => Top, string][] = [
  ['a quote', quote, '/0'], ['a div', div, '/0'], ['a footnote', note, '/0'], ['a quote in a quote', (...children) => quote(quote(...children)), '/0/0'],
  ['a list item', (...children) => item(paragraph(text('w')), ...children), '/0/0'],
  ['a section', section, '/0'], ['a quote below a section', (...children) => section(quote(...children)), '/0/0'],
  ['a section in a quote', (...children) => quote(section(...children)), '/0/0'],
]

describe('a caption behind a lost block', () => {
  it('has its lost id reported in a quote and in a div', () => {
    const expected = ['structure /0/0/0', 'field /0/1/caption/0/attrs']
    expect(write(quote(heading(ruby()), table(named(text('b')))))).toEqual(['> =\n>\n> | a |\n> ^ b\n', expected])
    expect(write(div(heading(ruby()), table(named(text('b')))))).toEqual([':::\n=\n\n| a |\n^ b\n:::\n', expected])
  })

  for (const [name, hold, path] of HOLDERS) {
    it(`has the reports that it has at the top level in ${name}`, () => {
      const at = name === 'a list item' ? 2 : 1
      for (const [lost, block] of Object.entries(LOST)) {
        for (const content of [() => named(text('b')), () => paragraph(text('b'), soft()), () => named(ruby(), text('b')), () => paragraph(text('b'))]) {
          const top = write(block(), table(content()))[1]
          expect(below(write(hold(block(), table(content())))[1], `${path}/${at}`), lost).toEqual(below(top, '/1'))
        }
      }
    })
  }

  it('is reported in each of the blocks behind it, also inside of them', () => {
    const tables = (): Block[] => [table(named(text('b'))), table(paragraph(text('c'))), div(table(named(text('d'))))]
    expect(write(quote(heading(ruby()), ...tables()))[1])
      .toEqual(['structure /0/0/0', 'field /0/1/caption/0/attrs', 'field /0/3/0/caption/0/attrs'])
    // Only the captions of the split off blocks differ, so no table and no div is lost.
    expect(write(quote(paragraph(text('a\n\nb')), ...tables()))[1])
      .toEqual(['field /0/0/0/value', 'field /0/1/caption/0/attrs', 'field /0/3/0/caption/0/attrs'])
  })

  it('is reported below the captions of other blocks', () => {
    const own = (): CaptionNode => caption(named(text('b')))
    const hosts: Block[] = [{ type: 'code_block', value: 'x\n', caption: own() },
      { type: 'block_quote', caption: own(), children: [paragraph(text('w'))] },
      { type: 'paragraph', role: 'image', caption: own(), children: [{ type: 'image', src: 'a', alt: 'a' }] }]
    for (const host of hosts) expect(write(quote(heading(ruby()), host))[1]).toEqual(['structure /0/0/0', 'field /0/1/caption/0/attrs'])
  })

  it('is reported where another caption reads as text, or where its own is reported whole', () => {
    // The empty captions read as text, so the parse has fewer captions than the tree.
    const [, reports] = write(quote(table(paragraph(ruby())), div(table(named(text('b'))))))
    expect(reports).toContain('field /0/1/0/caption/0/attrs')
    const image: Block = { type: 'paragraph', role: 'image', caption: caption(named(text('b'))), children: [{ type: 'image', src: 'a', alt: 'a' }] }
    expect(write(quote(paragraph(text('a\n\nb')), image))[1]).toEqual(['field /0/0/0/value', 'field /0/1/caption/0/attrs'])
  })

  it('keeps the report of its block where the caption loses more in the group than alone', () => {
    // Beside the split paragraph the text takes no escape, so it reads as the mark of a number.
    expect(write(quote(paragraph(text('a\n\nb')), table(named(text('#')))))).toEqual(['> a\n>\n> b\n>\n> | a |\n> ^ #\n',
      ['field /0/0/0/value', 'structure /0/1', 'field /0/1/caption/0/attrs']])
    const code: Block = { type: 'code_block', value: '^ \\#\n' }
    expect(write(quote(paragraph(text('a\n\nb')), table(named(text('#'))), code))[1]).toContain('structure /0/1')
  })

  it('is reported where a node that it holds is lost in front of it too', () => {
    const shared = ruby()
    expect(write(quote(heading(shared), table(named(shared, text('b')))))[1]).toContain('field /0/1/caption/0/attrs')
  })

  it('has no report where nothing in it is lost', () => {
    const code: Inline = { type: 'code', value: 'x' }
    expect(write(quote(heading(ruby()), table(paragraph(code)), table(paragraph(text('*k*')))))[1]).toEqual(['structure /0/0/0'])
  })
})
