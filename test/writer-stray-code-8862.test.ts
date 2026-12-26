import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, TableRowNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/write.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const braced = (value: string): Inline => ({ type: 'comment', form: 'braced', value })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

const FENCED = '``[z](u)`c`'
const ESCAPED = '\\`\\`\\[z](u)\\`c\\`'
const LOST = braced('q %} r')

function written(...children: DocumentNode['children']): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  return [source, diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

describe('backticks beside a node that has no spelling (carve#8862)', () => {
  it('escapes them in front of a comment', () => {
    expect(written(paragraph(text(FENCED), LOST, text('y')))).toEqual([`${ESCAPED}{% q %} r %}y\n`,
      ['field-unspellable /children/0/children/1/value', 'field-unspellable /children/0/children/2/value']])
  })

  it('escapes them in strong text and in the text behind the comment', () => {
    expect(written(paragraph(strong(text('$`m`')), LOST, text('c` d')))).toEqual(['*$\\`m\\`*{% q %} r %}c\\` d\n',
      ['field-unspellable /children/0/children/1/value', 'field-unspellable /children/0/children/2/value']])
  })

  it('escapes them in front of a break that ends the paragraph', () => {
    expect(written(paragraph(text(FENCED), { type: 'soft_break' }))).toEqual([`${ESCAPED}\n`,
      ['structure-unspellable /children/0/children/1']])
  })

  it.each<[string, Inline, string]>([
    ['a symbol', { type: 'symbol', name: 'a b' }, ':a b:'],
    ['a link', { type: 'link', href: 'a\nb', children: [text('a')] }, '[a](a\nb)'],
    ['a text with a line feed', text('a\nb'), 'a\nb'],
    ['small caps', { type: 'small_caps', children: [text('a')] }, 'a'],
  ])('escapes them in front of %s', (_, node, source) => {
    expect(written(paragraph(text(FENCED), node))[0]).toBe(`${ESCAPED}${source}\n`)
  })

  it('reports the text that a line comment takes in', () => {
    expect(written(paragraph(strong(text('$`m`')), { type: 'comment', form: 'line', value: 'q\nr' }, text('c` d')))).toEqual([
      '*$\\`m\\`* %% q rc\\` d\n',
      ['field-unspellable /children/0/children/1/value', 'field-unspellable /children/0/children/2/value']])
  })

  it('names the node that is lost, not the strong text beside it', () => {
    const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a\n\nb' }
    expect(written(paragraph(strong(text(FENCED)), raw, text('c` d')))[1]).toEqual(['structure-unspellable /children/0/children/1'])
  })

  it('escapes them where the text is split and where a list item holds it', () => {
    const line = paragraph(text('``[z](u)'), text('`c`'), LOST)
    expect(written(line)[0]).toBe(`${ESCAPED}{% q %} r %}\n`)
    expect(written({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [line] }] })[0])
      .toBe(`- ${ESCAPED}{% q %} r %}\n`)
  })

  it('leaves the other blocks as they are', () => {
    expect(written(paragraph(text('a `b')), paragraph(text(FENCED), LOST), paragraph(text('c `d')))[0])
      .toBe(`a \`b\n\n${ESCAPED}{% q %} r %}\n\nc \`d\n`)
  })

  it('escapes them in a caption, a title and a ruby base', () => {
    const line = [text(FENCED), { type: 'soft_break' } as const]
    const quote: Block = { type: 'block_quote', children: [paragraph(text('q'))], caption: { type: 'caption', children: [paragraph(...line)] } }
    expect(written(quote)[0]).toBe(`> q\n^ ${ESCAPED}\n`)
    expect(written({ type: 'admonition', kind: 'note', title: [text(FENCED), LOST], children: [paragraph(text('q'))] })[0])
      .toContain(`${ESCAPED}{% q %} r %}`)
    expect(written(paragraph({ type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text(FENCED), LOST], annotation: [text('a')] }] }))[0])
      .toContain(`${ESCAPED}{% q %} r %}`)
  })

  it('keeps the key of a collapsed reference', () => {
    const link: Inline = { type: 'link', href: '/u', key: 'a```b', namespace: 'link', refForm: 'collapsed', children: [text('a```b')] }
    const definition: DocumentNode['children'][number] = { type: 'link_reference_definition', key: 'a```b', namespace: 'link', href: '/u' }
    const [source, losses] = written(paragraph(text(`${FENCED} `), link, LOST), definition)
    expect(source).toContain('[a```b][]')
    expect(losses.filter((loss) => loss.endsWith('/key'))).toEqual([])
  })

  it('escapes them in the label of a full reference', () => {
    const link: Inline = { type: 'link', href: '/u', key: 'a', namespace: 'link', refForm: 'full', children: [text(FENCED)] }
    const definition: DocumentNode['children'][number] = { type: 'link_reference_definition', key: 'a', namespace: 'link', href: '/u' }
    // The writer escapes the inner closer too.
    expect(written(paragraph(link, LOST), definition)[0].replace('\\]', ']')).toContain(`[${ESCAPED}][a]{% q %} r %}\n`)
  })

  it('is not held back by the report of another text', () => {
    expect(written(paragraph(text(FENCED), LOST, text('```')))[0]).toMatch(`${ESCAPED}{% q %} r %}`)
  })

  it('is not held back by the report of another block', () => {
    const line = paragraph(text(FENCED), { type: 'soft_break' })
    expect(written(line, paragraph(text('a'), braced('q `` %} r')))[0]).toMatch(`${ESCAPED}\n\n`)
    expect(written(paragraph(text(FENCED), LOST), paragraph(text('x'), { type: 'comment', form: 'line', value: 'q' }, { type: 'code', value: '\\' }))[0])
      .toMatch(`${ESCAPED}{% q %} r %}\n\n`)
  })

  it('leaves a block as it is whose stray span stays', () => {
    const line = [{ type: 'code', value: 'q' }, { type: 'code', value: 'z' }, text(' a `b')] as const
    expect(written(paragraph(...line), paragraph(text(FENCED), { type: 'soft_break' }))[0]).toBe(`\`qz\` a \`b\n\n${ESCAPED}\n`)
  })

  it.each([
    ['x\\', 'a', 'x\\a'],
    ['x\\', '`a', 'x\\\\\\`a'],
    ['x\\', '\\`a', 'x\\\\\\\\\\`a'],
    ['x\\\\', 'a', 'x\\\\\\a'],
  ])('writes a split text as the whole one: %s, %s', (before, after, source) => {
    for (const texts of [[`${FENCED}${before}${after}`], [FENCED, before, after]]) {
      expect(written(paragraph(...texts.map(text), { type: 'soft_break' }))[0]).toBe(`${ESCAPED}${source}\n`)
    }
  })

  it('keeps a code span of the tree', () => {
    expect(written(paragraph({ type: 'code', value: 'x' }, text(` ${FENCED}`), LOST))[0]).toBe(`\`x\` ${ESCAPED}{% q %} r %}\n`)
  })
})

it.each([
  ['a blank behind the closer', 'q %} r', '*m*{% q %} r %}c\n'],
  ['a letter behind the closer', 'q %}r', '{*m*}{% q %}r %}c\n'],
  ['another comment behind the closer', 'q %}{% r', '{*m*}{% q %}{% r %}c\n'],
  ['no closer', 'q', '{*m*}{% q %}c\n'],
])('takes the form of a pair from what the comment leaves as text: %s (C2-W-069)', (_, value, source) => {
  expect(written(paragraph(strong(text('m')), braced(value), text('c')))[0]).toBe(source)
})

describe('a table cell beside a node that has no spelling', () => {
  const row = (...children: Inline[]): TableRowNode =>
    ({ type: 'table_row', children: [{ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] }] })
  const document = (...rows: TableRowNode[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [
    { type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: rows }] }] })

  it('escapes the backticks', () => {
    expect(writeWithDiagnostics(document(row(text(FENCED), LOST), row(text('x')))).source).toBe(`| ${ESCAPED}{% q %} r %} |\n| x |\n`)
  })

  it('keeps the columns aligned (C2-W-068)', () => {
    const { source } = writeWithDiagnostics(document(row(text(FENCED), LOST), row(text('x'))), { alignTables: true })
    const [first, second] = source.split('\n')
    expect(second).toHaveLength(first?.length ?? 0)
  })

  it('keeps a recorded wrap (C2-L-020)', () => {
    const path = '/children/0/children/0/children/0'
    const wraps = [{ line: 1, path: `${path}/children/0/children/0/children/0`, offset: FENCED.length + 1 }]
    const nodes = [{ path, startOffset: 0, endOffset: 21, continuationLines: 1 }, { path: `${path}/children/0`, startOffset: 1, endOffset: 20, wraps }]
    const { source } = writeWithDiagnostics(document(row(text(`${FENCED} b`), LOST)), { layout: { nodes } })
    expect(source).toMatch(/ \|\n\+ b\{% q %\} r %\} \|\n$/u)
  })
})
