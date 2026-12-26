// C2-B-067, C2-L-035, C2-W-088: the lines of a description list that no term opens are found where a cell writes a soft
// break as a space, behind a code block with the same line, and behind a line comment that a term gives up (carve#8801).
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline, TableCellNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const comment: Inline = { type: 'comment', form: 'line', value: 'c' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const term = (...children: Inline[]): Entry => ({ type: 'definition_term', children })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const quote = (...children: Block[]): Entry => description({ type: 'block_quote', children })
const list = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const code = (value: string): Block => ({ type: 'code_block', value })
const cell = (...children: Inline[]): TableCellNode => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })
const table = (...rows: TableCellNode[][]): Block => ({
  type: 'table', columns: rows[0]!.map(() => ({ type: 'table_column' })),
  children: [{ type: 'table_body', children: rows.map((children) => ({ type: 'table_row', children })) }],
})
const bullet = (value: string): Block => ({
  type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [paragraph(text(value))] }],
})

function write(...children: Block[]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

describe('a soft break in a table cell', () => {
  it('keeps the escapes around it', () => {
    expect(write(list(description(table([cell(text('*x*'), soft, text('y'))]))))).toEqual([': | \\*x* y |\n', ['/0', '/0/0/0/0/0/0/0/1']])
    expect(write(list(description(table([cell(text('a'), soft, text('*b*')), cell(text('*c*'))]))))[0]).toBe(': | a \\*b* | \\*c* |\n')
    expect(write(list(description(table([cell(soft, text('*b*'), soft), cell(text('*c*'))]))))[0]).toBe(': |  \\*b*  | \\*c* |\n')
    expect(write(table([cell(text('a'), soft, text('*b*'))]))[0]).toBe('| a \\*b* |\n')
  })

  it('does not end the search for the lines behind nine cells', () => {
    const rows = Array.from({ length: 9 }, () => [cell(text('*x*'), soft, text('y'))])
    const [source] = write(list(description(table(...rows)), description(paragraph(text('*b*')))))
    expect(source).toBe(`: ${Array<string>(9).fill('| \\*x* y |').join('\n  ')}\n: \\*b*\n`)
  })

  it('keeps the escapes inside another node', () => {
    const strong: Inline = { type: 'strong', children: [text('a'), soft, text('b')] }
    expect(write(list(description(table([cell(strong, text(' *c*'))]))))[0]).toBe(': | *a b* \\*c* |\n')
  })

  it('compares the text behind a node with a blank line, which a cell writes as spaces', () => {
    const strong: Inline = { type: 'strong', children: [text('a'), { type: 'code', value: 'x\n\ny' }] }
    expect(write(list(description(bullet('q'), table([cell(strong, text(' *c*'))]))))[0]).toBe(': - q\n\n  | *a`x  y`* \\*c* |\n')
  })

  it.each<[string, Inline, string]>([
    ['a soft break in a node', { type: 'strong', children: [text('x'), soft, text('y')] }, '*x y*'],
    ['a line feed in a nested text', { type: 'strong', children: [text('x\ny')] }, '*x y*'],
    ['a line feed in an image', { type: 'image', src: 'u', alt: 'x\ny' }, '![x y](u)'],
  ])('compares the texts behind %s of a cell', (_, node, spelled) => {
    const texts = ['`c', '*b*', '`c'].map((value) => paragraph(text(value)))
    expect(write(list(quote(table([cell(text('`c')), cell(node)])), quote(...texts)))[0])
      .toBe(`: > | \\\`c | ${spelled} |\n: > \\\`c\n  >\n  > \\*b*\n  >\n  > \`c\n`)
  })

  it('compares the texts behind a lost break in a cell', () => {
    const caps: Inline = { type: 'small_caps', children: [soft, text('q'), hard] }
    expect(write(list(description(table([cell(caps, text('a *c* d'))]))))[0]).toBe(': |  q\\ |\n  + a \\*c* d |\n')
    expect(write(list(quote(table([cell(comment, soft, text('k'))]), paragraph(text('[a](u)')))))[0]).toMatch(/\n {2}> \\\[a\]\(u\)\n$/)
  })

  it('finds the content of a cell across rows', () => {
    const rows = [[cell(text('- i'), hard, text('a'), soft, text('*b*')), cell(text('*c*'))]]
    expect(write(list(description(paragraph(text('x')), table(...rows)))))
      .toEqual([': x\n\n  | - i\\ | \\*c* |\n  + a \\*b* | |\n', ['/0', '/0/0/1/0/0/0/0/3']])
  })
})

describe('a block without inlines above a text with the same line', () => {
  it.each<[string, Block, string]>([
    ['a code block', code('*b*\n'), '```\n  *b*\n  ```'],
    ['a raw block', { type: 'raw_block', format: 'html', value: '*b*\n' }, '```=html\n  *b*\n  ```'],
    ['a block comment', { type: 'comment', form: 'block', value: '*b*' }, '%%%\n  *b*\n  %%%'],
    ['a line comment', { type: 'comment', form: 'line', value: '*b*' }, '%% *b*'],
  ])('compares the text below %s', (_, block, source) => {
    expect(write(list(description(bullet('q'), block, paragraph(text('*b*')))))[0]).toBe(`: - q\n\n  ${source}\n\n  \\*b*\n`)
  })

  it('finds the text below many blank bodies', () => {
    const blank = Array.from({ length: 9 }, () => code('\n'))
    expect(write(list(description(bullet('q'), ...blank, paragraph(text('*b*')))))[0])
      .toBe(`: - q\n${'\n  ```\n\n  ```\n'.repeat(9)}\n  \\*b*\n`)
  })
})

describe('a term whose blank line stands above a line comment', () => {
  it('keeps the list open', () => {
    const lost = ['/0/0/2', '/0/0/3']
    expect(write(list(term(text('a'), soft, soft, comment), description(paragraph(text('*z*')))))).toEqual([':: a\n\n%% c\n: \\*z*\n', lost])
    expect(write(list(term(text('a'), soft, soft, comment)), paragraph(text('*z*')))).toEqual([':: a\n\n%% c\n\n\\*z*\n', lost])
  })

  it('ends the list at a text behind the comment', () => {
    const [source] = write(list(term(text('a'), soft, soft, comment, soft, text('b')), description(paragraph(text('*z*')))))
    expect(source).toBe(':: a\n\n%% c\n   b\n: \\*z*\n')
  })

  it('ends the list at a bare marker behind the comment', () => {
    expect(write(list(term(text('a'), soft, soft, comment), description(paragraph(soft, text('*z*'))))))
      .toEqual([':: a\n\n%% c\n:\n  \\*z*\n', ['/0/0/2', '/0/0/3', '/0/1']])
  })

  it('reports no entry above another comment', () => {
    const entries = [term(text('a'), soft, soft, comment), description(paragraph(text('z')))]
    expect(write({ type: 'definition_list', children: [...entries, { type: 'comment', form: 'line', value: 'c' }] }))
      .toEqual([':: a\n\n%% c\n: z\n\n%% c\n', ['/0/0/2', '/0/0/3', '/0/2']])
  })

  it('reports the comment where the term opens the list again', () => {
    const entries = [description(paragraph(text('q')), code('q\n')), term(text('a'), soft, soft, comment), description(paragraph(text('z')))]
    expect(write(list(...entries))).toEqual([': q\n\n  ```\n  q\n  ```\n:: a\n\n%% c\n: z\n', ['/0', '/0/1/2', '/0/1/3']])
  })

  it('compares the blocks that do not read back in the open list', () => {
    const items = [[paragraph(soft, text('b'))], [paragraph(text('*z*'))]]
    const bullets: Block = {
      type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: items.map((children) => ({ type: 'list_item', children })),
    }
    expect(write(list(term(text('a'), soft, soft, comment), description(bullets)))[0]).toBe(':: a\n\n%% c\n: -\n    b\n  - \\*z*\n')
  })
})
