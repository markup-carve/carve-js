// C2-W-016, C2-W-117: a blank line would end the block, so the line feeds of one in a code span are written as spaces.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { childNodes, type DocumentNode, type Inline, type LineNode, type Node } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const code = (value: string): Inline => ({ type: 'code', value })
const paragraph = (...children: Inline[]): DocumentNode['children'][number] => ({ type: 'paragraph', children })
const written = (...children: DocumentNode['children']): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

function codeValues(root: Node): string[] {
  return root.type === 'code' ? [root.value] : childNodes(root).flatMap(codeValues)
}

/** The source of `document` and its losses. The source gives each code span back in the value it was written in. */
function write(document: DocumentNode): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code: name, path }) => `${name} ${path}`)]
}

it('keeps the markup and the include in imported code inert', () => {
  const { source, diagnostics } = importDocument('<p>See <code>a\n\nb *x* {{ c.crv }}</code> x</p>', { from: 'html' })
  expect(source).toBe('See `a  b *x* {{ c.crv }}` x\n')
  expect(diagnostics.map(({ code: name, path }) => [name, path])).toEqual([['field-unspellable', '/children/0/children/1/value']])
  expect(codeValues(parse(source))).toEqual(['a  b *x* {{ c.crv }}'])
})

describe('a blank line in a code span', () => {
  it.each([
    ['one', 'a\n\nb', '`a  b`'],
    ['beside other line feeds', 'a\nb\n\nc\nd', '`a\nb  c\nd`'],
    ['two, one with blanks', 'a\n\n \t\nb', '`a   \t b`'],
    ['at the edges', '\n\na\n\n', '`  a  `'],
    ['alone', '\n\n', '`  `'],
    ['with CR LF', 'a\r\n\r\nb', '`a\r \r b`'],
    ['before a comment', 'a\n\n%% x\nb', '`a  %% x\nb`'],
    ['around a fence', 'a\n\n```\n\nb', '`a  ```  b`'],
    ['behind a backtick', '`\n\nb`', '`` `  b` ``'],
    ['whose joined line would be a table row', 'a\n|x\n\ny|\nz', '`a |x  y|\nz`'],
  ])('%s', (_, value, source) => {
    expect(write(written(paragraph(code(value)), paragraph({ type: 'text', value: 'same' })))).toEqual([
      `${source}\n\nsame\n`, ['field-unspellable /children/0/children/0/value'],
    ])
    expect(codeValues(parse(source))).toHaveLength(1)
  })

  it.each<[string, DocumentNode['children'][number], string, string]>([
    ['a quote', { type: 'block_quote', children: [{ type: 'paragraph', children: [code('a\n\n> b')] }] }, '> `a  > b`\n', '/children/0'],
    ['a list item', { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
      { type: 'list_item', children: [{ type: 'paragraph', children: [code('a\n\n- b')] }] }] }, '- `a  - b`\n', '/children/0/children/0'],
    ['a strong', paragraph({ type: 'strong', children: [code('a\n\nb')] }), '*`a  b`*\n', '/children/0'],
    ['a note', paragraph({ type: 'inline_footnote', children: [code('a\n\nb')] }), '^[`a  b`]\n', '/children/0'],
    ['a heading', { type: 'heading', level: 1, children: [code('a\n\nb')] }, '= `a  b`\n', ''],
    ['a line block', { type: 'line_block', children: [{ type: 'line', children: [code('a\n\nb')] }] }, '::: |\n`a  b`\n:::\n', '/children/0'],
  ])('in %s', (_, block, source, path) => {
    expect(write(written(block))).toEqual([source, [`field-unspellable /children/0${path}/children/0/value`]])
    expect(codeValues(parse(source))).toHaveLength(1)
  })

  it('leaves the span of a line block cut at another line feed', () => {
    const block: DocumentNode['children'][number] = { type: 'line_block', children: [{ type: 'line', children: [code('a\n\nb\nc')] }] }
    expect(write(written(block))).toEqual(['::: |\n`a  b\nc`\n:::\n', ['structure-unspellable /children/0/children/0/children/0']])
  })

  it.each([
    ['a\n\nb', 'c', '`a  bc`', ['field-unspellable /children/0/children/0/value']],
    ['a\n', '\nb', '`a  b`', []],
    ['a', 'b\n\nc', '`ab  c`', []],
  ])('in two code spans with nothing between them: %j and %j', (first, second, source, losses) => {
    expect(write(written(paragraph(code(first), code(second))))).toEqual([
      `${source}\n`, [...losses, 'structure-unspellable /children/0/children/1'],
    ])
  })

  it.each([
    ['a\n\na\n- b', '`a  a - bz`'],
    ['a\n\n:::\nx\n:::', '`a  :::\nx :::z`'],
  ])('that a second repair writes from the joined value: %j', (value, source) => {
    expect(write(written(paragraph(code(value), code('z'))))).toEqual([
      `${source}\n`, ['field-unspellable /children/0/children/0/value', 'structure-unspellable /children/0/children/1'],
    ])
  })

  it('counts the lines of a stanza without the blank one', () => {
    const line = (...children: Inline[]): LineNode => ({ type: 'line', children })
    const lossesOf = (...lines: LineNode[]): string[] => write(written({ type: 'line_block', children: lines }))[1]
    const emphasis: Inline = { type: 'emphasis', children: [{ type: 'text', value: '{/]' }] }
    expect(lossesOf(line(emphasis, { type: 'text', value: '}' }), line(code('a\nb\n\nc')))).toEqual([
      'structure-unspellable /children/0/children/0', 'structure-unspellable /children/0/children/1/children/0',
    ])
    expect(lossesOf(line(code('a\nb\n\nc')), line(code('x'), code('y')))).toEqual([
      'structure-unspellable /children/0/children/0/children/0', 'structure-unspellable /children/0/children/1/children/1',
    ])
  })
})
