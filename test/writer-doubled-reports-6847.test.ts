// One report names one loss, at the node that did not read back (C2-W-117, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { Attrs, Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const text = (value: string, attrs?: Attrs): Inline => ({ type: 'text', value, ...attrs === undefined ? {} : { attrs } })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

function written(...children: Block[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

it('names an empty text that is lost once, without its attributes', () => {
  const item = (...children: Block[]): object => ({ type: 'list_item', children })
  const list = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
    children: [item(paragraph(text('a'), soft), paragraph(text('', { id: 'i' }), soft, soft))] } as Block
  expect(written(list)).toEqual(['- a\n', ['0/children/1', '1/children/0', '1/children/1', '1/children/2']
    .map((place) => `structure-unspellable /children/0/children/0/children/${place}`)])
})

describe('code spans that are written as one (C2-W-112)', () => {
  const code = (value: string): Inline => ({ type: 'code', value })
  const raw: Inline = { type: 'raw_inline', format: 'html', value: 'ab' }

  it('names only the second one where a text and a raw inline follow', () => {
    expect(written(paragraph(code('a'), code('b'), text('{=html} '), raw))).toEqual(['`ab`\\{=html} `ab`{=html}\n',
      ['structure-unspellable /children/0/children/1']])
  })

  it('names no title that holds them, below another loss', () => {
    const div = { type: 'div', title: [code('<'), code('b>'), text('{.x}')], children: [paragraph(text('i'))] } as Block
    expect(written(paragraph(text('x', { classes: ['x'] })), div)[1])
      .toEqual(['field-unspellable /children/0/children/0/attrs', 'structure-unspellable /children/1/title/1'])
  })
})

it('keeps the report of a lost link behind joined code spans', () => {
  const code = (value: string, attrs?: Attrs): Inline => ({ type: 'code', value, ...attrs === undefined ? {} : { attrs } })
  const link: Inline = { type: 'link', href: 'a b', children: [soft] }
  expect(written(paragraph(code('b'), code('`', { keyValues: [['k', 'v']] }), link, text(':k[a]')))[1])
    .toContain('structure-unspellable /children/0/children/2')
})
