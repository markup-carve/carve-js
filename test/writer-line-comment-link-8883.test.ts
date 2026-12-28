// C2-W-088, C2-W-117: a text that a line comment takes is no text of the source, so no node in front of it is escaped (carve#8883).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { render, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const link = (...children: Inline[]): Inline => ({ type: 'link', href: 'u', children })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const image = (alt: string): Inline => ({ type: 'image', src: 'u', alt })
const comment: Inline = { type: 'comment', form: 'line', value: 'q' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const cell = (...children: Inline[]): Block => ({
  type: 'table',
  columns: [{ type: 'table_column' }],
  children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
    { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] },
  ] }] }],
})

/** The source of the block, and its losses. */
function write(block: Block): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [block] }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a link in front of a line comment', () => {
  const nodes = [link(text('[a](u)')), comment, text('[z](u)')]

  it('stays in a cell', () => {
    const [source, losses] = write(cell(...nodes))
    expect(source).toBe('| [\\[a\\](u)](u) %% q[z](u) |\n')
    const at = '/children/0/children/0/children/0/children/0/children/0/children'
    expect(losses).toEqual([`field-unspellable ${at}/1/value`, `field-unspellable ${at}/2/value`])
    expect(render(source)).toContain('<a href="u">[a](u)</a>')
  })

  it('stays in a paragraph, a heading and a title', () => {
    expect(write(paragraph(...nodes))).toEqual([
      '[\\[a\\](u)](u) %% q[z](u)\n',
      ['field-unspellable /children/0/children/1/value', 'field-unspellable /children/0/children/2/value'],
    ])
    expect(write({ type: 'heading', level: 1, children: nodes })[0]).toBe('= [\\[a\\](u)](u) %% q[z](u)\n')
    expect(write({ type: 'div', title: [link(text('a')), comment, link(strong(text('[z](u)')))], children: [paragraph(text('b'))] })[0])
      .toBe('::: "[a](u) %% q[*[z](u)*](u)"\nb\n:::\n')
  })

  it('stays where the comment takes a node that holds the text', () => {
    expect(write(paragraph(link(text('a')), comment, strong(text('[z](u)'))))[0]).toBe('[a](u) %% q{*[z](u)*}\n')
    expect(write(paragraph(image('a'), comment, image('[z](u)')))[0]).toBe('![a](u) %% q![[z](u)](u)\n')
  })

  it('leaves the text on the next line a text', () => {
    expect(write(paragraph(link(text('a')), comment, text('[z](u)'), { type: 'soft_break' }, text('[y](u)')))[0])
      .toBe('[a](u) %% q\\[z](u)\n\\[y](u)\n')
    expect(write(paragraph(link(text('a')), comment, text('z\n[y](u)')))[0]).toBe('[a](u) %% qz\n\\[y](u)\n')
  })
})

describe('a soft break in a cell', () => {
  it('does not end the comment', () => {
    expect(write(cell(link(text('a')), comment, text('b'), { type: 'soft_break' }, link(text('[z](u)'))))[0]).toBe('| [a](u) %% qb [[z](u)](u) |\n')
  })
})

describe('other nodes in front of a line comment', () => {
  it('stay too', () => {
    const raw: Inline = { type: 'raw_inline', format: 'html', value: '<b>' }
    const code: Inline = { type: 'code', value: 'a', attrs: { classes: ['x'] } }
    expect(write(paragraph(image('a'), comment, text('![z](u)')))[0]).toBe('![a](u) %% q![z](u)\n')
    expect(write(paragraph(raw, comment, text('`x`{=html}')))[0]).toBe('`<b>`{=html} %% q`x`{=html}\n')
    expect(write(paragraph(code, comment, text('{.x}')))[0]).toBe('`a`{.x} %% q{.x}\n')
  })

  it('a text there that spells a link stays a text', () => {
    expect(write(paragraph(text('[a](u)'), comment, link(text('z'))))[0]).toBe('\\[a](u) %% q[z](u)\n')
  })
})

describe('what a line comment does not take', () => {
  it('is told by the source, also where a report names the comment itself', () => {
    const [source, losses] = write(paragraph(link(text('a')), text(''), comment, text('[z](u)'), { type: 'soft_break' }, text('x')))
    expect(source).toBe('[a](u) %% q[z](u)\nx\n')
    expect(losses).toContain('structure-unspellable /children/0/children/2')
  })

  it('ends at a hard break that splits the row', () => {
    const source = write(cell(link(text('a')), comment, text('b'), { type: 'hard_break' }, text('[z](u)')))[0]
    expect(source).toBe('| [a](u) %% qb\\ |\n+ \\[z](u) |\n')
  })

  it('is told apart from a comment that stands in a line block or in another comment', () => {
    const line: Block = { type: 'line_block', children: [{ type: 'line', children: [text('b'), comment] }] }
    const nested = paragraph(link(text('a')), comment, text('c'), comment, text('[z](u)'))
    const children = [line, nested, paragraph(link(text('d')), comment, text('[y](u)'))]
    expect(writeWithDiagnostics({ type: 'document', astVersion: '3.0', children }).source)
      .toBe('::: |\nb\n:::\n\n[a](u) %% qc %% q[z](u)\n\n[d](u) %% q[y](u)\n')
  })

  it('stays escaped behind an image with a line feed', () => {
    const two: Inline = { type: 'image', src: 'i', alt: 'x\n[z](u)' }
    expect(write(paragraph(text('a'), comment, link(text('b')), two))[0]).toBe('a %% q[b](u)![x\n\\[z](u)](i)\n')
  })

  it('stays escaped where a code span takes the percent signs', () => {
    const blocks = [
      paragraph({ type: 'code', value: '' }, { type: 'comment', form: 'line', value: 'hi`` ' }, text('{.x}')),
      paragraph({ type: 'text', value: 'y', attrs: { classes: ['x'] } }),
    ]
    expect(writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: blocks }).source).toBe('`` %% hi``\\{.x}\n\ny\n')
  })
})
