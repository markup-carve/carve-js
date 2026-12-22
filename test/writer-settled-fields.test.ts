import { expect, it } from 'vitest'
import type { Block, Inline, ParagraphNode, TextNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): TextNode => ({ type: 'text', value })
const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })

function check(block: Block, source: string, field: string): void {
  expect(writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] })).toMatchObject({
    source,
    diagnostics: [{ code: 'field-unspellable', path: '/children/0/' + field }],
  })
}

it('keeps marks aligned after dropping an image description or group label (carve#8381)', () => {
  const image: Inline = { type: 'image', src: 'u', alt: 'x', longDescription: [paragraph(text('_'))] }
  check(paragraph(image, text(' <b>')), '![x](u) \\<b>\n', 'children/0/longDescription')
  check({ type: 'div', groupLabel: 'a]', children: [paragraph(text('<b>'))] }, ':::\n\\<b>\n:::\n', 'groupLabel')
})

it('tests pairs in the combined text of flattened code titles (carve#8381)', () => {
  const strong = (value: string): Inline => ({ type: 'strong', children: [text(value)] })
  const titleCase = (title: Inline[], value: string) => {
    check({ type: 'code_block', syntax: 'r', title, value: 'x\n' }, '```r "' + value + '"\nx\n```\n', 'title')
  }
  titleCase([strong('abc'), text(' _x_')], 'abc \\_x_')
  titleCase([{ type: 'code', value: '/' }, text(' _x_')], '/ \\_x_')
  titleCase([text('foo'), strong('_x_')], 'foo_x_')
  titleCase([{ type: 'code', value: '_x_' }], '\\_x_')
})

it('skips an omitted title when aligning text in the next list item (carve#8381)', () => {
  check({
    type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
    children: [
      { type: 'list_item', children: [{ type: 'code_block', title: [{ type: 'code', value: '/`' }], value: 'x\n' }] },
      { type: 'list_item', children: [paragraph(text('<b>'))] },
    ],
  }, '- ```\n  x\n  ```\n- \\<b>\n', 'children/0/children/0/title')
})
