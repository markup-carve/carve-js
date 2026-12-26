// C2-W-117: the first block that is written takes the place behind the marker of an item or a description (carve#8831).
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline, ListItemNode, ListNode } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

type Entry = DefinitionListNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const pair: Inline = { type: 'strong', children: [] }
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 2, children })
const item = (...children: Block[]): ListItemNode => ({ type: 'list_item', children })
const list = (children: ListItemNode[], fields: Partial<ListNode> = {}): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', ...fields, children })
const term = (value: string): Entry => ({ type: 'definition_term', children: [text(value)] })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const definitions = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const extension = (...fallback: Block[]): Block => ({ type: 'block_extension', name: 'x.y', version: '1', children: [], fallback })
const b = paragraph(text('b'))
const z = paragraph(text('z'))

/** The source, which `fmt` keeps, and the paths of the losses without `children`. */
function write(...children: Block[]): [string, string[]] {
  const extensions = JSON.stringify(children).includes('"x.y"') ? { extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] } : {}
  const document: DocumentNode = { type: 'document', astVersion: '3.0', ...extensions, children }
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  expect(format(source)).toBe(source)
  return [source, diagnostics.map(({ code, path }) => `${code === 'structure-unspellable' ? '' : `${code} `}${path!.replaceAll('/children', '')}`)]
}

/** Blank blocks that open a body, with the paths below the body that are reported. */
const LEADS: [string, Block[], string[]][] = [
  ['an empty pair', [paragraph(pair)], ['/0', '/0/0']],
  ['a soft break', [paragraph(soft)], ['/0', '/0/0']],
  ['an empty text', [paragraph(text(''))], ['/0']],
  ['no children', [paragraph()], ['/0']],
  ['an empty heading', [heading()], ['/0']],
  ['two blank paragraphs', [paragraph(pair), paragraph(soft)], ['/0', '/0/0', '/1', '/1/0']],
  ['a blank paragraph and an empty heading', [paragraph(pair), heading()], ['/0', '/0/0', '/1']],
  ['a pair with attributes', [{ type: 'paragraph', attrs: { id: 'k' }, children: [pair] }], ['/0']],
  ['an extension around an empty pair', [extension(paragraph(pair))], ['/0', '/0/fallback/0', '/0/fallback/0/0']],
]

describe.each(LEADS)('a body that starts with %s', (_, blocks, lost) => {
  const at = (path: string): string[] => lost.map((below) => path + below)

  it('keeps its place in a description list', () => {
    expect(write(definitions(term('t'), description(...blocks, b), term('u'), description(z))))
      .toEqual([':: t\n: b\n:: u\n: z\n', at('/0/1')])
  })

  it('keeps its place as an item, first, middle and last, tight and loose', () => {
    expect(write(list([item(...blocks, b), item(z)]))).toEqual(['- b\n- z\n', at('/0/0')])
    expect(write(list([item(z), item(...blocks, b), item(z)], { spacing: 'loose' }))).toEqual(['- z\n\n- b\n\n- z\n', at('/0/1')])
    expect(write(list([item(z), item(...blocks, b)]))).toEqual(['- z\n- b\n', at('/0/1')])
  })

  it('keeps the marker of an ordered and of a task item', () => {
    const ordered = { marker: { kind: 'ordered', style: '1', delimiter: ')', start: 2 } } as const
    expect(write(list([item(...blocks, b), item(z)], ordered))).toEqual(['2) b\n3) z\n', at('/0/0')])
    expect(write(list([{ ...item(...blocks, b), task: { mark: 'x' } }, item(z)]))).toEqual(['- [x] b\n- z\n', at('/0/0')])
  })
})

it.each<[string, Block, string]>([
  ['list', list([item(b)]), '- - b\n- z\n'],
  ['quote', { type: 'block_quote', children: [b] }, '- > b\n- z\n'],
  ['code block', { type: 'code_block', value: 'c\n' }, '- ```\n  c\n  ```\n- z\n'],
  ['heading', heading(text('b')), '- == b\n- z\n'],
])('puts a %s behind the marker', (_, block, source) => {
  expect(write(list([item(paragraph(pair), block), item(z)]))).toEqual([source, ['/0/0/0', '/0/0/0/0']])
})

it.each<[string, Block]>([['an empty paragraph', paragraph()], ['an empty pair', paragraph(pair)], ['an empty extension', extension()]])(
  'keeps a nested list below its text, and names no loss of the texts, behind %s', (_, lead) => {
    const inner = list([item(paragraph(text('c')))])
    const [source, losses] = write(list([item(lead, b, inner), item(lead, b, z)]))
    expect(source).toBe('- b\n  - c\n- b\n\n  z\n')
    expect(losses.filter((path) => !/^\/0\/[01]\/0(?:\/0)?$/u.test(path))).toEqual([])
  })

it('names the losses behind the blank block, and in lists below it, where the supplied tree has them', () => {
  const inner = list([item(paragraph(soft), b), item(), item(paragraph(text('c'), { type: 'strong', children: [] }))])
  expect(write(list([item(paragraph(pair), b, inner), item(z)]))).toEqual(['- b\n  - b\n  - %%\n  - c\n- z\n',
    ['/0/0/0', '/0/0/0/0', '/0/0/2/0/0', '/0/0/2/0/0/0', '/0/0/2/1', '/0/0/2/2/0/1']])
})

it('names the fields of a text in the blank block', () => {
  const marked: Inline = { type: 'text', value: '', attrs: { id: 'k' } }
  expect(write(list([item(paragraph(marked, pair), b), item(z)])))
    .toEqual(['- b\n- z\n', ['/0/0/0', 'field-unspellable /0/0/0/0/attrs', '/0/0/0/1']])
})

it('takes the first content of an extension that gives its fallback', () => {
  expect(write(list([item(extension(paragraph(pair), b)), item(z)])))
    .toEqual(['- b\n- z\n', ['/0/0/0', '/0/0/0/fallback/0', '/0/0/0/fallback/0/0']])
})

it('takes the first content of a section, which has no form of its own', () => {
  const section = (...children: Block[]): Block => ({ type: 'section', children })
  const lost = ['/0/0/0', '/0/0/0/0', '/0/0/0/0/0']
  expect(write(list([item(section(paragraph(pair)), b), item(z)]))).toEqual(['- b\n- z\n', lost])
  expect(write(list([item(section(paragraph(pair), b)), item(z)]))).toEqual(['- b\n- z\n', lost])
  expect(write(list([item(section(paragraph(pair))), item(z)]))).toEqual(['- %%\n- z\n', ['/0/0', '/0/0/0', '/0/0/0/0/0']])
})

it('still reports an extension whose source gives way to a fallback with such a body', () => {
  const own: Block = { type: 'block_extension', name: 'x.y', version: '1', children: [],
    fallback: [paragraph(), list([item(paragraph(), b)])], source: { form: 'leaf', name: 'demo', body: 'x\n' } }
  expect(write(own)).toEqual(['- b\n', ['/0', '/0/fallback/0', '/0/fallback/1/0/0']])
})

it('leaves a blank paragraph behind content, and one outside such a body, as it was', () => {
  const source = (...children: Block[]): string => writeWithDiagnostics({ type: 'document', astVersion: '3.0', children }).source
  expect(source(list([item(b, paragraph(pair), z)]))).toBe('- b\n\n\n\n  z\n')
  expect(source(paragraph(pair), b)).toBe('\n\nb\n')
})
