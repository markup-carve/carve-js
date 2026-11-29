import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse } from '../src/api.ts'
import { type DocumentNode, type TableCellNode } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'

function bodyCell(tree: DocumentNode): TableCellNode {
  const table = tree.children[0]
  if (table?.type !== 'table') throw new Error('expected a table')
  const body = table.children.find((section) => section.type === 'table_body')
  const row = body?.children.find((child) => child.type === 'table_row')
  if (row === undefined) throw new Error('expected a body row')
  return row.children[0]!
}

describe('0.1 block table cells (carve-js#5814)', () => {
  // Port of 0.1 test/a-block-cell-contributes-content-not-spelling.test.ts (carve-js#5814).
  it('exports code block content without its fence or language in a table cell', () => {
    const tree = parse('|= H |\n| x |')
    bodyCell(tree).children = [
      { type: 'code_block', value: 'first\nsecond\n', syntax: 'js' },
    ]
    expect(toMarkdown(tree).output).toBe('| H |\n| --- |\n| first second |\n')
    expect(importDocument(toMarkdown(tree).output, { from: 'gfm' }).source).toBe('|= H |\n| first second |\n')
  })

  it('keeps code block cell text through GFM readback across 500 nearby shapes', () => {
    let variants = 0
    for (let word = 0; word < 25; word++) {
      for (let shape = 0; shape < 20; shape++) {
        const first = `first${word}`
        const second = `second${shape}`
        const tree = parse('|= H |\n| x |')
        const cell = bodyCell(tree)
        const before = shape % 2 === 0 ? [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'before' }] }] : []
        const after = shape % 3 === 0 ? [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'after' }] }] : []
        cell.children = [...before, { type: 'code_block', value: `${first}\n${second}\n`, syntax: `lang${shape}` }, ...after]
        const expected = [...before.map(() => 'before'), first, second, ...after.map(() => 'after')].join(' ')
        const markdown = toMarkdown(tree).output
        expect(markdown, `${word}/${shape}`).toBe(`| H |\n| --- |\n| ${expected} |\n`)
        expect(importDocument(markdown, { from: 'gfm' }).source, `${word}/${shape}`).toBe(`|= H |\n| ${expected} |\n`)
        variants++
      }
    }
    expect(variants).toBe(500)
  })
})
