// C2-B-067, C2-W-088, C2-W-117: the texts of a description list that no term opens keep the escapes that keep them text,
// whatever block its descriptions start with (carve#8793).
import { describe, expect, it } from 'vitest'
import { childNodes, type Block, type DefinitionListNode, type DocumentNode, type Inline, type Node } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (value: string): Block => ({ type: 'heading', level: 1, children: [text(value)] })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const described = (value: string): Entry => description(paragraph(text(value)))
const list = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const braced: Entry = { type: 'comment', form: 'braced', value: 'c' }

const tree = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

/** The source of `blocks`, and the paths of its losses without `children`. */
function write(...blocks: Block[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree(...blocks))
  expect(diagnostics.every(({ code }) => code === 'structure-unspellable')).toBe(true)
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

/** The only block of `source`, without the generated fields and positions of the parse. */
function read(source: string): Block {
  const [block] = parse(source).children
  return JSON.parse(JSON.stringify(block, (key: string, value: unknown) => key === 'pos' ? undefined : value)) as Block
}

/** The inline nodes of `nodes` and below that are neither text nor a break. */
function constructs(nodes: readonly Node[]): string[] {
  return nodes.flatMap((node) => [
    ...['strong', 'link', 'inline_footnote', 'code'].includes(node.type) ? [node.type] : [], ...constructs(childNodes(node))])
}

describe('a description list that no term opens', () => {
  it('keeps the escapes behind a heading', () => {
    expect(write(list(description(heading('x')), described('*b*')))).toEqual([': = x\n: \\*b*\n', ['/0']])
  })

  it('keeps the escapes behind a braced comment', () => {
    expect(write(list(described('x'), braced, described('*b*')))).toEqual([': x\n\n{% c %}\n: \\*b*\n', ['/0', '/0/1']])
    const term: Entry = { type: 'definition_term', children: [text('*t*')] }
    expect(write(list(braced, term, described('*b*')))).toEqual(['{% c %}\n:: \\*t*\n: \\*b*\n', ['/0', '/0/0']])
  })

  it('keeps the escapes in and behind a quote', () => {
    expect(write(list(description(quote(paragraph(text('a'), soft, text('*b*')))), described('*c*'))))
      .toEqual([': > a\n  > \\*b*\n: \\*c*\n', ['/0']])
    expect(write(list(description({ ...quote(paragraph(text('*b*'))), attrs: { classes: ['k'] } } as Block))))
      .toEqual([': {.k}\n  > \\*b*\n', ['/0']])
  })

  it('keeps the escapes in a bullet list', () => {
    expect(write(list(description(read('- Z'))))).toEqual([': - Z\n', ['/0']])
    const item = { type: 'list_item', children: [paragraph(text('*b*'))] }
    const bullets = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [item] } as Block
    expect(write(list(description(bullets)))).toEqual([': - \\*b*\n', ['/0']])
  })

  it('keeps the texts in and beside a title', () => {
    const titled = (value: string): Block => ({ type: 'admonition', kind: 'warning', title: [text(value)], children: [paragraph(text('x'))] })
    expect(write(list(description(titled('a *b*'))))).toEqual([': ::: warning "a \\*b*"\n  x\n  :::\n', ['/0']])
    expect(write(quote(titled('!'), list(description(heading('x')))))[0]).toBe('> ::: warning "!"\n> x\n> :::\n>\n> : = x\n')
  })

  it('finds a line that ends with a non-breaking space', () => {
    expect(write(list(description(heading('x')), described('*b*\u00a0')))[0]).toBe(': = x\n: \\*b*\u00a0\n')
  })

  it('keeps the escape of a text beside a break inside another node', () => {
    const emphasis: Inline = { type: 'emphasis', children: [text('a'), soft, text('b')] }
    const item = { type: 'list_item', children: [paragraph(text('*b* '), emphasis)] }
    const bullets = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [item] } as Block
    const term: Entry = { type: 'definition_term', children: [text('a')] }
    expect(write(list(braced, term, description(bullets)))[0]).toBe('{% c %}\n:: a\n: - \\*b* /a\n    b/\n')
  })

  it('reads a line comment behind a blank line as a block', () => {
    const comment: Inline = { type: 'comment', form: 'line', value: 'c' }
    const lost = ['/0', '/0/0/0/2']
    expect(write(list(description(paragraph(text('a'), soft, soft, comment)), described('*z*')))).toEqual([': a\n\n  %% c\n: \\*z*\n', lost])
    const titled: Block = { type: 'heading', level: 1, children: [text('a'), soft, soft, comment] }
    expect(write(list(description(titled, paragraph(text('*z*')))))).toEqual([': = a\n\n  %% c\n\n  \\*z*\n', lost])
  })

  it('reads the attributes above a blank line as a paragraph', () => {
    const leading = paragraph(soft, text('a'))
    for (const [host, block] of [[{ ...leading, attrs: { id: 'a' } }, '{#a}'], [{ ...leading, lang: 'en' }, '{:en}']] as [Block, string][]) {
      expect(write(list(description(paragraph(text('a')), host), described('*b*'))))
        .toEqual([`: a\n\n  ${block}\n\n  a\n: \\*b*\n`, ['/0', '/0/0/1/0']])
    }
  })

  it('finds a blank line across an empty text', () => {
    expect(write(list(description(paragraph(text('a'), soft, text(''), soft, text('b'))), described('*z*'))))
      .toEqual([': a\n\n  b\n: \\*z*\n', ['/0', '/0/0/0/3']])
  })

  it('reports no node beside the list that reads back', () => {
    const strong: Inline = { type: 'strong', children: [text('a* b')] }
    expect(write(list(description(heading('x'))), paragraph(strong))).toEqual([': = x\n\n{*a* b*}\n', ['/0']])
  })

  it('keeps the empty blocks of a quote apart from its text', () => {
    expect(write(quote(heading(''), paragraph(text('')), paragraph(text('*b*'))))[0]).toBe('>\n>\n> \\*b*\n')
  })

  it.each([
    '- Z\n- Z', '- Z\n\n  - Z', '1. Z\n2. Z', '- [ ] Z', '> > Z\n> > Z', '> - Z', '| Z | Z |\n| Z | Z |', '|= Z |\n| Z |',
    ':::\nZ\n\nZ\n:::', '::: warning "Z"\nZ\n:::', '::: |\nZ\nZ\n:::', ':: Z\n: Z', '- :: Z\n  : Z', '```\nq\n```',
  ])('holds only text where a description starts with %j', (source) => {
    for (const value of ['*b*', '[a](u)', '^[n]', '`c']) {
      const block = JSON.parse(JSON.stringify(read(source)).replaceAll('"Z"', JSON.stringify(value))) as Block
      for (const entries of [[description(block)], [description(block), described(value)], [described('x'), description(block), braced,
        described(value)]]) {
        const written = writeWithDiagnostics(tree(list(...entries), paragraph(text(value)))).source
        expect([written, constructs(parse(written).children)]).toEqual([written, []])
      }
    }
  })
})
