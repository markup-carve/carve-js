// C2-W-057: an item, a description or a term without content is written as its marker and an empty comment (carve#8802).
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline, InlineExtensionNode, ListItemNode, ListNode } from '../src/ast.ts'
import { format, parse, writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const item = (...children: Block[]): ListItemNode => ({ type: 'list_item', children })
const list = (children: ListItemNode[], fields: Partial<ListNode> = {}): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', ...fields, children })
const term = (...children: Inline[]): Entry => ({ type: 'definition_term', children })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const definitions = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const a = paragraph(text('a'))

/** The source, which `fmt` keeps, and the paths of the losses without `children`. */
function write(...children: Block[]): [string, string[]] {
  const extensions = JSON.stringify(children).includes('"x.y"') ? { extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] } : {}
  const document: DocumentNode = { type: 'document', astVersion: '3.0', ...extensions, children }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  expect(format(source)).toBe(source)
  expect(diagnostics.every(({ code, path }) => code === (path!.endsWith('/attrs') ? 'field-unspellable' : 'structure-unspellable'))).toBe(true)
  return [source, diagnostics.map(({ path }) => path!.replaceAll('/children', ''))]
}

/** Each way to hold nothing, with the paths below the body that are reported. */
const EMPTY: [string, Block[], string[]][] = [
  ['no child', [], []],
  ['an empty paragraph', [paragraph()], ['/0']],
  ['an empty heading', [heading()], ['/0']],
  ['a heading of a soft break', [heading(soft)], ['/0']],
  ['a paragraph of a soft break', [paragraph(soft)], ['/0/0']],
  ['a paragraph of blanks', [paragraph(text(' '))], ['/0']],
  ['two empty blocks', [heading(), paragraph()], ['/0', '/1']],
]

describe.each(EMPTY)('a body with %s', (_, blocks, held) => {
  const at = (path: string): string[] => [path, ...held.map((below) => path + below)]

  it('is a comment in an item, first, last and alone', () => {
    expect(write(list([item(...blocks), item(a)]))).toEqual(['- %%\n- a\n', at('/0/0')])
    expect(write(list([item(a), item(...blocks)]))).toEqual(['- a\n- %%\n', at('/0/1')])
    expect(write(list([item(...blocks)]))).toEqual(['- %%\n', at('/0/0')])
  })

  it('is a comment in a description, and the next term still opens', () => {
    expect(write(definitions(term(text('t')), description(...blocks), term(text('u')))))
      .toEqual([':: t\n: %%\n:: u\n', at('/0/1')])
  })
})

it('keeps the marker of an ordered and of a task item', () => {
  const ordered = { marker: { kind: 'ordered', style: '1', delimiter: '.', start: 2 } } as const
  expect(write(list([item(), item(a)], ordered))[1]).toEqual(['/0/0'])
  expect(parse(write(list([item(), item(a)], ordered))[0]).children[0]).toMatchObject(ordered)
  expect(write(list([{ ...item(), task: { mark: 'x' } }, item(a)]))).toEqual(['- [x] %%\n- a\n', ['/0/0']])
})

it('is a comment in a term, whose loss covers what it held', () => {
  for (const content of [[], [text('')], [soft]]) {
    expect(write(definitions(term(...content), description(a)))).toEqual([':: %%\n: a\n', ['/0/0']])
  }
})

it('keeps the lists and quotes around it, and the blank lines of a loose list', () => {
  expect(write({ type: 'block_quote', children: [list([item(a, list([item()])), item(a)])] }))
    .toEqual(['> - a\n>   - %%\n> - a\n', ['/0/0/0/1/0']])
  expect(write(list([item(a), item(), item(a)], { spacing: 'loose' }))).toEqual(['- a\n\n- %%\n\n- a\n', ['/0/1']])
})

it('takes the comment where an extension without a source gives an empty fallback', () => {
  const extension: Block = { type: 'block_extension', name: 'x.y', version: '1', children: [], fallback: [paragraph()] }
  expect(write(list([item(extension), item(a)]))).toEqual(['- %%\n- a\n', ['/0/0', '/0/0/0', '/0/0/0/fallback/0']])
})

it('leaves out an empty heading anywhere else', () => {
  expect(write({ type: 'block_quote', children: [heading(), a] })).toEqual(['> a\n', ['/0/0']])
  expect(write(list([item(heading(), a)]))).toEqual(['- a\n', ['/0/0/0']])
})

describe('a body that is empty because of an extension or a field', () => {
  const inline = (fallback: Inline[], source?: InlineExtensionNode['source']): InlineExtensionNode =>
    ({ type: 'inline_extension', name: 'x.y', version: '1', children: [], fallback, ...(source && { source }) })
  const refused = (...fallback: Inline[]): Block => paragraph(inline(fallback, { form: 'inline', name: 'kbd', body: 'a]' }))
  const wiki = (value: string): Block => paragraph(inline([text(value)], { form: 'inline', name: 'wiki', body: 'a' }))

  it('names the field of a text and the break in a fallback', () => {
    expect(write(list([item(paragraph({ ...text(' '), attrs: { id: 'b' } })), item(a)])))
      .toEqual(['- %%\n- a\n', ['/0/0', '/0/0/0', '/0/0/0/0/attrs']])
    expect(write(list([item(paragraph(inline([soft]))), item(a)])))
      .toEqual(['- %%\n- a\n', ['/0/0', '/0/0/0/0', '/0/0/0/0/fallback/0']])
  })

  it('keeps the source of an extension in another item', () => {
    expect(write(list([item(refused()), item(wiki('hello'))]))).toEqual(['- %%\n- :wiki[a]\n', ['/0/0', '/0/0/0/0']])
  })
})
