// C2-W-117, C2-W-066: a text value that is read back unchanged is not reported, whatever else in the document has a loss.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline, Node } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const CELL = 'children/1/children/0/children/1/children/0/children/0/value'
const TABLE = '{table}\n```csv\nA,B\n1,"b\nc"\n```\n'

/** The tree of `source`, in which the first code span gets a value that no source spells. */
function broken(source: string): DocumentNode {
  const document = JSON.parse(JSON.stringify(parse(source))) as DocumentNode
  const pending: Node[] = [...document.children]
  for (let node = pending.shift(); node !== undefined; node = pending.shift()) {
    if (node.type === 'code') {
      node.value = 'a\n\nb'
      return document
    }
    if ('children' in node) pending.push(...node.children)
  }
  throw new Error('no code span')
}

const losses = (document: DocumentNode): string[] => writeWithDiagnostics(document).diagnostics.map(({ path }) => path ?? '')

describe('a data table cell with a line feed beside another loss', () => {
  it.each([
    ['behind it', `\`a\` x\n\n${TABLE}`, '/children/0/children/0'],
    ['in front of it', `${TABLE}\n\`a\` x\n`, '/children/1/children/0'],
['with a blank line', `\`a\` x\n\n${TABLE.replace('b\nc', 'b\n\nc')}`, '/children/0/children/0'],
    ['twice', `\`a\` x\n\n${TABLE}\n${TABLE}`, '/children/0/children/0'],
    ['in a quote', `\`a\` x\n\n> ${TABLE.trimEnd().replaceAll('\n', '\n> ')}\n`, '/children/0/children/0'],
    ['in a list item', `\`a\` x\n\n- y\n\n  ${TABLE.trimEnd().replaceAll('\n', '\n  ')}\n`, '/children/0/children/0'],
  ])('reports only the other loss: %s', (_, source, path) => {
    const document = broken(source)
    expect(writeWithDiagnostics(document).source).toBe(source.replace('`a`', '`a\n\nb`'))
    expect(losses(document)).toEqual([path])
  })

  it('still reports an equal text in a paragraph', () => {
    const document = broken(`\`a\` x\n\ny\n\n${TABLE}`)
    const paragraph = document.children[1]
    if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
    paragraph.children = [{ type: 'small_caps', children: [{ type: 'text', value: 'b\nc' }] }]
    expect(losses(document)).toEqual(['/children/0/children/0', '/children/1/children/0', '/children/1/children/0/children/0/value'])
  })

  it('still reports the cell of a pipe table', () => {
    const document = broken(`\`a\` x\n\n${TABLE}`)
    const table = document.children[1]
    if (table?.type !== 'table') throw new Error('no table')
    table.children[0]!.attrs = { id: 'i' }
    expect(losses(document)).toContain(`/children/1/${CELL}`)
  })
})

it('reports a text that a line comment takes, where another loss gives an equal text', () => {
  const text = (value: string): Inline => ({ type: 'text', value })
  const document = broken('`a`\n\n| c |\n')
  document.children[0] = { type: 'paragraph', children: [text('x\ny')] }
  const table = document.children[1]
  const row = table?.type === 'table' && table.children[0]?.type === 'table_body' ? table.children[0].children[0] : undefined
  const cell = row?.type === 'table_row' ? row.children[0]?.children[0] : undefined
  if (cell?.type !== 'cell_paragraph') throw new Error('no cell')
  cell.children = [text('a'), { type: 'comment', form: 'line', value: 'n' }, text('x'), text('|'.repeat(605))]
  expect(losses(document)).toContain('/children/1/children/0/children/0/children/0/children/0/children/2/value')
})
