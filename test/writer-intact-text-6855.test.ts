// C2-W-117, C2-W-066: a text value that is read back unchanged is not reported, whatever else in the document has a loss.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline, Node, ParagraphNode, TableNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const CELL = 'children/1/children/0/children/1/children/0/children/0/value'
const TABLE = '{table}\n```csv\nA,B\n1,"b\nc"\n```\n'

/** The tree of `source`, in which the first math span gets a value that no source spells. */
function broken(source: string): DocumentNode {
  const document = JSON.parse(JSON.stringify(parse(source))) as DocumentNode
  const pending: Node[] = [...document.children]
  for (let node = pending.shift(); node !== undefined; node = pending.shift()) {
    if (node.type === 'math') {
      node.value = 'a\n\nb'
      return document
    }
    if ('children' in node) pending.push(...node.children)
  }
  throw new Error('no math span')
}

const losses = (document: DocumentNode): string[] => writeWithDiagnostics(document).diagnostics.map(({ path }) => path ?? '')

describe('a data table cell with a line feed beside another loss', () => {
  it.each([
    ['behind it', `$\`a\` x\n\n${TABLE}`, '/children/0/children/0'],
    ['in front of it', `${TABLE}\n$\`a\` x\n`, '/children/1/children/0'],
['with a blank line', `$\`a\` x\n\n${TABLE.replace('b\nc', 'b\n\nc')}`, '/children/0/children/0'],
    ['twice', `$\`a\` x\n\n${TABLE}\n${TABLE}`, '/children/0/children/0'],
    ['in a quote', `$\`a\` x\n\n> ${TABLE.trimEnd().replaceAll('\n', '\n> ')}\n`, '/children/0/children/0'],
    ['in a list item', `$\`a\` x\n\n- y\n\n  ${TABLE.trimEnd().replaceAll('\n', '\n  ')}\n`, '/children/0/children/0'],
  ])('reports only the other loss: %s', (_, source, path) => {
    const document = broken(source)
    expect(writeWithDiagnostics(document).source).toBe(source.replace('`a`', '`a\n\nb`'))
    expect(losses(document)).toEqual([path])
  })

  it('still reports an equal text in a paragraph', () => {
    const document = broken(`$\`a\` x\n\ny\n\n${TABLE}`)
    const paragraph = document.children[1]
    if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
    paragraph.children = [{ type: 'small_caps', children: [{ type: 'text', value: 'b\nc' }] }]
    expect(losses(document)).toEqual(['/children/0/children/0', '/children/1/children/0', '/children/1/children/0/children/0/value'])
  })

  it('still reports the cell of a pipe table', () => {
    const document = broken(`$\`a\` x\n\n${TABLE}`)
    const table = document.children[1]
    if (table?.type !== 'table') throw new Error('no table')
    table.children[0]!.attrs = { id: 'i' }
    expect(losses(document)).toContain(`/children/1/${CELL}`)
  })
})

it('reports a text that a line comment takes, where another loss gives an equal text', () => {
  const text = (value: string): Inline => ({ type: 'text', value })
  const document = broken('$`a`\n\n| c |\n')
  document.children[0] = { type: 'paragraph', children: [text('x\ny')] }
  const table = document.children[1]
  const row = table?.type === 'table' && table.children[0]?.type === 'table_body' ? table.children[0].children[0] : undefined
  const cell = row?.type === 'table_row' ? row.children[0]?.children[0] : undefined
  if (cell?.type !== 'cell_paragraph') throw new Error('no cell')
  cell.children = [text('a'), { type: 'comment', form: 'line', value: 'n' }, text('x'), text('|'.repeat(605))]
  expect(losses(document)).toContain('/children/1/children/0/children/0/children/0/children/0/children/2/value')
})

describe('a data table cell that another block takes', () => {
  const FENCE = 'a\n\n```\n\nb'
  const math = (value: string): ParagraphNode => ({ type: 'paragraph', children: [{ type: 'math', display: false, value }] })
  const table = (value = 'b\nc'): TableNode => {
    const node = JSON.parse(JSON.stringify(parse(TABLE).children[0])) as TableNode
    const body = node.children[1]
    const row = body?.type === 'table_body' ? body.children[0] : undefined
    const content = row?.type === 'table_row' ? row.children[1]?.children[0] : undefined
    if (content?.type !== 'cell_paragraph') throw new Error('no cell')
    content.children = [{ type: 'text', value }]
    return node
  }
  const written = (...children: DocumentNode['children']): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
  const taken = ['/children/1/children/0', '/children/2', `/children/2/${CELL}`]

  it.each([
    ['a CR LF', 'b\r\nc', 'b\nc'],
    ['U+0000', 'b\n\0', 'b\n\uFFFD'],
    ['an unpaired surrogate', 'b\n\uD800', 'b\n\uFFFD'],
  ])('is reported beside a changed cell that reads back equal to it: %s', (_, changed, value) => {
    expect(losses(written(table(changed), math(FENCE), table(value)))).toEqual([`/children/0/${CELL}`, ...taken])
  })

  it('is told apart from an equal table that reads back', () => {
    expect(losses(written(table(), math(FENCE), table()))).toEqual(taken)
  })

  it('is told apart from an equal cell of another table', () => {
    for (const source of [TABLE.replace('c"\n', 'c"\n2,"d\ne"\n'), TABLE.replace('1,', '2,')]) {
      expect(losses(written(...parse(source).children, math(FENCE), table()))).toEqual(taken)
    }
  })

  it('is reported beside an equal table whose caption reads back changed', () => {
    const captioned = table()
    captioned.caption = { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'a\nb' }] }] }
    expect(losses(written(captioned, math(FENCE), table()))).toContain(taken[2])
  })

  it('is reported in a list with a field that no source spells', () => {
    const list = parse('- a\n').children[0]
    if (list?.type !== 'list') throw new Error('no list')
    list.spacing = 'loose'
    list.children[0]!.children = [math('a\n\nb'), table()]
    expect(losses(written(math(FENCE), list))).toContain(`/children/1/children/0/children/1/${CELL}`)
  })
})

it('reports no loss for a cell beside one that holds a block', () => {
  const document = broken('$`a` x\n\n' + TABLE)
  const table = document.children[1]
  const body = table?.type === 'table' ? table.children[1] : undefined
  const row = body?.type === 'table_body' ? body.children[0] : undefined
  if (row?.type !== 'table_row') throw new Error('no row')
  row.children[0]!.children = [{ type: 'paragraph', children: [{ type: 'text', value: '1' }] }]
  expect(losses(document)).toEqual(['/children/0/children/0', '/children/1/children/1/children/0/children/0'])
})
