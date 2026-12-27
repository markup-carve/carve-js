// C2-W-002, C2-W-117: a loss that no spelling avoids is reported, and the texts beside it still take their escapes (carve#8916).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph } from './support/tree.ts'

const ARROW = '\\<\\=\\=\\=\\>'
const text = (value: string): Inline => ({ type: 'text', value })
const softBreak: Inline = { type: 'soft_break' }
const arrow = (): Block => paragraph(text('<===>'))
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const heading = (level: number, ...children: Inline[]): Block => ({ type: 'heading', level, children })
const loose = (...children: Block[]): Block => ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
  children: [{ type: 'list_item', children }] })
const labeled = (...children: Block[]): Block => ({ type: 'div', groupLabel: 'a]b', children })

const field = (path: string): string => `field-unspellable ${path}`
const node = (path: string): string => `structure-unspellable ${path}`

function write(tree: DocumentNode, options?: Parameters<typeof writeWithDiagnostics>[1]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree, options)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a text beside a loss that no spelling avoids', () => {
  it('reads back beside a CR at the end of a line', () => {
    expect(write(documentOf(quote(paragraph(text('a\r')), arrow()))))
      .toEqual([`> a\r\n>\n> ${ARROW}\n`, [field('/children/0/children/0/children/0/value')]])
  })

  it('reads back in front of a soft break at the end of its block', () => {
    expect(write(documentOf(paragraph(text('[z](u)')), paragraph(text('<===>'), softBreak))))
      .toEqual([`\\[z](u)\n\n${ARROW}\n`, [node('/children/1/children/1')]])
    expect(write(documentOf(heading(2, text('<===>'), softBreak)))).toEqual([`== ${ARROW}\n`, [node('/children/0/children/1')]])
  })

  it('reads back in a loose list of one item', () => {
    expect(write(documentOf(loose(arrow())))).toEqual([`- ${ARROW}\n`, [field('/children/0/spacing')]])
  })

  it('reads back beside an empty paragraph', () => {
    expect(write(documentOf(quote(paragraph(), arrow())))).toEqual([`> ${ARROW}\n`, [node('/children/0/children/0')]])
    expect(write(documentOf(quote(paragraph(), paragraph(text('...'))))))
      .toEqual(['> \\...\n', [node('/children/0/children/0')]])
  })

  it('reads back in a heading below the last level', () => {
    expect(write(documentOf(heading(77, text('<===>'))))).toEqual([`====== ${ARROW}\n`, [field('/children/0/level')]])
  })

  it('reads back in a div whose label is lost, with no report of its own', () => {
    expect(write(documentOf(labeled(arrow())))).toEqual([`:::\n${ARROW}\n:::\n`, [field('/children/0/groupLabel')]])
    expect(write(documentOf(labeled(paragraph(text('1. n')), paragraph(text('!='))))))
      .toEqual([':::\n1\\. n\n\n\\!=\n:::\n', [field('/children/0/groupLabel')]])
  })

  it('reads back in a directive that loses its target', () => {
    expect(write(documentOf({ type: 'directive', kind: 'toc', tocTarget: 'figures', children: [arrow()] })))
      .toEqual([`::: toc\n${ARROW}\n:::\n`, [field('/children/0/tocTarget')]])
  })
})

describe('several losses in one group', () => {
  it('reads back in a heading below the last level that starts with a soft break', () => {
    expect(write(documentOf(heading(9, softBreak, text('<===>')))))
      .toEqual([`====== ${ARROW}\n`, [field('/children/0/level'), node('/children/0/children/0')]])
  })

  it('reads back in a loose list that an empty text splits', () => {
    const item = (...children: Block[]) => ({ type: 'list_item' as const, children })
    const list: Block = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
      children: [item(arrow(), paragraph(text(''))), item(arrow())] }
    expect(write(documentOf(list))[0]).toBe(`- ${ARROW}\n- ${ARROW}\n`)
    expect(write(documentOf(quote(list)))[0]).toBe(`> - ${ARROW}\n> - ${ARROW}\n`)
  })

  it('reads back at both places of a block that stands twice in the tree', () => {
    const shared = loose(arrow())
    expect(write(documentOf(shared, paragraph(text('a')), shared))[0]).toBe(`- ${ARROW}\n\na\n\n- ${ARROW}\n`)
  })

  it('a loss below a lost field is found by the next write', () => {
    expect(write(documentOf(quote(heading(7, text('<===>'), softBreak)))))
      .toEqual([`> ====== ${ARROW}\n`, [field('/children/0/children/0/level'), node('/children/0/children/0/children/1')]])
  })

  it('each one is reported once, in the order of the document', () => {
    const [source, reports] = write(documentOf(quote(labeled(paragraph(), arrow()), loose(quote(paragraph(), arrow())))))
    expect(source).toBe(`> :::\n> ${ARROW}\n> :::\n>\n> - > ${ARROW}\n`)
    expect(reports).toEqual([field('/children/0/children/0/groupLabel'), node('/children/0/children/0/children/0'),
      field('/children/0/children/1/spacing'), node('/children/0/children/1/children/0/children/0/children/0')])
  })

  it('a text with a stray backtick beside it reads back too', () => {
    const line = paragraph(text('``[z](u)`c`'), softBreak)
    expect(write(documentOf(quote(line, arrow())))[0]).toBe(`> \\\`\\\`\\[z](u)\\\`c\\\`\n>\n> ${ARROW}\n`)
  })

  it('a value that is lost too keeps its report', () => {
    const [source, reports] = write(documentOf(labeled(paragraph(text('<===>'), text('y\r')), paragraph(text('b')))))
    expect(source).toBe(`:::\n${ARROW}y\r\n\nb\n:::\n`)
    expect(reports).toEqual([field('/children/0/groupLabel'), field('/children/0/children/0/children/1/value')])
  })
})

describe('the write beside a loss', () => {
  it('adds no backslash to a text that reads back bare', () => {
    expect(write(documentOf(quote(paragraph(), paragraph(text('a, (b).')), loose(paragraph(text('c < d')))))))
      .toEqual(['> a, (b).\n>\n> - c < d\n', [node('/children/0/children/0'), field('/children/0/children/2/spacing')]])
  })

  it('leaves the tree as it was', () => {
    const make = (): DocumentNode => documentOf(quote(labeled(paragraph(), arrow()), heading(9, text('<===>'), softBreak)), loose(arrow()))
    const tree = make()
    write(tree)
    expect(JSON.stringify(tree)).toBe(JSON.stringify(make()))
    expect(treesEqual(tree, make())).toBe(true)
  })

  it('keeps the escapes with a layout', () => {
    const { layout } = parseWithLayout('')
    expect(write(documentOf(quote(paragraph(), arrow())), { layout })[0]).toBe(`> ${ARROW}\n`)
    expect(write(documentOf(loose(arrow())), { layout })[0]).toBe(`- ${ARROW}\n`)
  })
})
