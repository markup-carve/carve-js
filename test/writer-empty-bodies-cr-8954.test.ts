// C2-W-057, C2-W-016: the line ending takes a lone CR, so a body that holds nothing else is empty and is written as its marker
// and an empty comment (carve#8954).
import { describe, expect, it } from 'vitest'
import type { Block, DefinitionListNode, DocumentNode, Inline, ListItemNode, ListNode } from '../src/ast.ts'
import { format, formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import { growthRatio } from './support/growth.ts'

type Entry = DefinitionListNode['children'][number]
type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const item = (...children: Block[]): ListItemNode => ({ type: 'list_item', children })
const list = (children: ListItemNode[], fields: Partial<ListNode> = {}): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', ...fields, children })
const term = (...children: Inline[]): Entry => ({ type: 'definition_term', children })
const description = (...children: Block[]): Entry => ({ type: 'definition_description', children })
const definitions = (...children: Entry[]): Block => ({ type: 'definition_list', children })
const note = (...children: Block[]): Top => ({ type: 'footnote', namespace: 'footnote', key: 'n', children })
const documentOf = (...children: Top[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
const a = paragraph(text('a'))
const cr = paragraph(text('\r'))

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const document = documentOf(...children)
  const before = structuredClone(document)
  const { source, diagnostics } = writeWithDiagnostics(document)
  expect(document).toEqual(before)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure ${path}`)

describe('a body of one CR', () => {
  it('is a comment in an item, first, later and alone', () => {
    expect(write(list([item(cr), item(a)]))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0')])
    expect(write(list([item(paragraph(text('b'))), item(cr)]))).toEqual(['- b\n- %%\n', lost('/0/1', '/0/1/0/0')])
    expect(write(list([item(a), item(cr), item(a)]))).toEqual(['- a\n- %%\n- a\n', lost('/0/1', '/0/1/0/0')])
    expect(write(list([item(cr)]))).toEqual(['- %%\n', lost('/0/0', '/0/0/0/0')])
  })

  it('is reported as a paragraph of one soft break is', () => {
    expect(write(list([item(cr), item(a)]))).toEqual(write(list([item(paragraph(soft)), item(a)])))
  })

  it('is a comment in an ordered, a task and a loose item', () => {
    const marker = { kind: 'ordered', style: '1', delimiter: '.', start: 2 } as const
    expect(write(list([item(cr), item(a)], { marker }))).toEqual(['{start=2}\n. %%\n. a\n', lost('/0/0', '/0/0/0/0')])
    expect(write(list([{ ...item(cr), task: { mark: ' ' } }, item(a)]))).toEqual(['- [ ] %%\n- a\n', lost('/0/0', '/0/0/0/0')])
    expect(write(list([item(cr), item(a)], { spacing: 'loose' }))).toEqual(['- %%\n\n- a\n', lost('/0/0', '/0/0/0/0')])
  })

  it('is a comment in a description and in a term', () => {
    expect(write(definitions(term(text('t')), description(cr), term(text('u')), description(a))))
      .toEqual([':: t\n: %%\n:: u\n: a\n', lost('/0/1', '/0/1/0/0')])
    expect(write(definitions(term(text('\r')), description(a)))).toEqual([':: %%\n: a\n', lost('/0/0')])
  })

  it('is a comment in a list in a quote and in an item', () => {
    expect(write({ type: 'block_quote', children: [list([item(cr), item(a)])] }))
      .toEqual(['> - %%\n> - a\n', lost('/0/0/0', '/0/0/0/0/0')])
    expect(write(list([item(a, list([item(cr)])), item(a)])))
      .toEqual(['- a\n  - %%\n- a\n', lost('/0/0/1/0', '/0/0/1/0/0/0')])
  })

  it('may hold blanks, soft breaks and more lines of one CR', () => {
    expect(write(list([item(paragraph(text(' \r '))), item(a)]))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0')])
    expect(write(list([item(paragraph(text('\r'), soft, text('\r'))), item(a)])))
      .toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0', '/0/0/0/1', '/0/0/0/2')])
  })
})

it('takes out the lines of one CR that open a body', () => {
  expect(write(list([item(cr, a), item(a)]))).toEqual(['- a\n- a\n', lost('/0/0/0', '/0/0/0/0')])
  expect(write(list([item(paragraph(text('\r'), soft, text('b'))), item(a)])))
    .toEqual(['- b\n- a\n', ['field /0/0/0/0/value', 'structure /0/0/0/1']])
  expect(write(list([item(paragraph(text('\r\nb'))), item(a)]))).toEqual(['- b\n- a\n', ['field /0/0/0/0/value']])
})

it('names the footnote that holds one CR, and keeps the list in another', () => {
  const written = (source: string): [string, (string | undefined)[]] => {
    const { source: output, diagnostics } = writeWithDiagnostics(parse(source))
    return [output, diagnostics.map(({ path }) => path?.replaceAll('/children', ''))]
  }
  expect(written('x[^n]\n\n[^n]: \r ')).toEqual(['x[^n]\n\n[^n]: \r\n', ['/1', '/1/0/0']])
  expect(written('x[^n]\n\n[^n]: - \r \n  - a')).toEqual(['x[^n]\n\n[^n]: - %%\n  - a\n', ['/1/0/0', '/1/0/0/0/0']])
})

it('keeps the marker of a heading of one CR in a footnote, where no comment can stand', () => {
  const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
  expect(write(note(heading(text('\r'))))).toEqual(['[^n]: = \r\n', lost('/0/0')])
  expect(write(note(heading(text('\r')), a))).toEqual(['[^n]: = \r\n\n  a\n', lost('/0/0')])
  expect(write(note(heading(soft, text('\r')), a))[0]).toBe('[^n]: = \r\n\n  a\n')
  expect(write(note(cr, heading(text('\r'))))[0]).toBe('[^n]: = \r\n')
  expect(write(note({ type: 'section', children: [heading(text('\r'))] }, a))[0]).toBe('[^n]: = \r\n\n  a\n')
  expect(write(list([item(heading(text('\r')), a), item(a)]))).toEqual(['- a\n- a\n', lost('/0/0/0')])
})

it('keeps the attribute line in front of a CR where nothing else keeps the footnote', () => {
  const named = (...children: Inline[]): Block => ({ ...paragraph(...children), attrs: { id: 'x' } }) as Block
  const kept = '[^n]: {#x}\n  \r\n'
  const fields = (path: string): string[] => [`field ${path}/attrs`, `field ${path}/0/value`]
  expect(write(note(named(text('\r'))))).toEqual([kept, fields('/0/0')])
  expect(write(note(paragraph(soft), named(text('\r'))))).toEqual([kept, [...lost('/0/0', '/0/0/0'), ...fields('/0/1')]])
  expect(write(note(cr, named(text('\r'))))).toEqual([kept, [...lost('/0/0', '/0/0/0'), ...fields('/0/1')]])
  expect(write(note(named(soft, text('\r'))))[0]).toBe(kept)
  expect(write(note({ type: 'section', children: [named(text('\r'))] }))[0]).toBe(kept)
  expect(write(note({ ...cr, lang: 'de' } as Block))[0]).toBe('[^n]: {:de}\n  \r\n')
  expect(parse(kept).children).toMatchObject([{ type: 'footnote' }])
  expect(write(note(named(text('\r')), a))).toEqual(['[^n]: a\n', lost('/0/0')])
})

it('keeps that line where the source of the other content gives way to a blank fallback', () => {
  const named = { ...cr, attrs: { id: 'x' } } as Block
  const written = (...fallback: Block[]): [string, (string | undefined)[]] => {
    const refused = { type: 'block_extension', name: 'x.y', version: '1', children: [], source: { form: 'fence', name: 'zz', body: 'q' },
      fallback } as unknown as Block
    const { source, diagnostics } = writeWithDiagnostics({ ...documentOf(note(named, refused)),
      extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] })
    expect(parse(source).children).toMatchObject([{ type: 'footnote' }])
    return [source, diagnostics.map(({ path }) => path?.replaceAll('/children', ''))]
  }
  expect(written()).toEqual(['[^n]: {#x}\n  \r\n', ['/0/0/attrs', '/0/0/0/value', '/0/1']])
  expect(written(paragraph(soft))).toEqual(['[^n]: {#x}\n  \r\n', ['/0/0/attrs', '/0/0/0/value', '/0/1', '/0/1/fallback/0/0']])
  expect(written(cr)[1]).toEqual(['/0/0/attrs', '/0/0/0/value', '/0/1', '/0/1/fallback/0/0/value'])
  expect(written(a)[0]).toBe('[^n]: a\n')
})

it('reports a paragraph with attributes, and not the CR in it', () => {
  const named = (child: Inline): Block => ({ ...paragraph(child), attrs: { id: 'x' } }) as Block
  expect(write(list([item(named(text('\r'))), item(a)]))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0')])
  expect(write(list([item(named(soft)), item(a)]))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0')])
})

it('keeps the CR that another CR or content follows', () => {
  for (const children of [[text('\r\r')], [text('\r'), text('\r')], [text('\r \r')]]) {
    const [source, losses] = write(list([item(paragraph(...children)), item(a)]))
    expect(parse(source).children).toMatchObject([list([item(cr), item(a)])])
    expect(losses).toEqual([`field /0/0/0/${children.length - 1}/value`])
  }
  expect(write(list([item(paragraph(text('\rb'))), item(a)]))).toEqual(['- \rb\n- a\n', []])
})

it('keeps a CR behind a break where content follows it in the next node', () => {
  const b = text('b')
  const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
  const written = (...children: Inline[]): [string, string[]] => write(list([item(paragraph(...children)), item(a)]))
  expect(written(text('\n\r'), b)).toEqual(['- \rb\n- a\n', ['field /0/0/0/0/value']])
  expect(written(text('\n\r'), text('\r'))[0]).toBe('- \r\r\n- a\n')
  expect(written(text('\r\n\r'), { type: 'strong', children: [b] })[0]).toBe('- \r*b*\n- a\n')
  expect(written(caps(soft, text('\r')), b)[0]).toBe('- \rb\n- a\n')
  expect(written(caps(text('\r'), soft, text('\r')), b)[0]).toBe('- \rb\n- a\n')
  expect(written(soft, text('\r'), b)[0]).toBe('- \rb\n- a\n')
  expect(written(text('\r'), text('\nb'))[0]).toBe('- b\n- a\n')
  expect(written(text('\r'), caps(soft, b))[0]).toBe('- b\n- a\n')
})

it('keeps the CR of a list and of a term in a caption, which is one line', () => {
  const quote = (block: Block): Block => ({ type: 'block_quote', children: [a], caption: { type: 'caption', children: [block] } }) as Block
  expect(write(quote(list([item(cr), item(a)])))[0]).toBe('> a\n^ \r a\n')
  expect(write(quote(definitions(term(text('\r')), description(a))))[0]).toBe('> a\n^ \r a\n')
})

it('leaves a paragraph of one CR outside a list as it was', () => {
  expect(write(cr, a)).toEqual(['\r\n\na\n', ['field /0/0/value']])
  expect(write({ type: 'block_quote', children: [cr] })).toEqual(['> \r\n', ['field /0/0/0/value']])
})

it('takes time that grows with the lines of one CR', () => {
  const lines = (count: number): DocumentNode => documentOf(
    list(Array.from({ length: count }, () => item(cr))),
    list([item(paragraph(...Array.from({ length: count }, (_, at) => at % 2 === 0 ? text('\r') : soft), text('b')))]))
  const { ratio } = growthRatio(() => { writeWithDiagnostics(lines(250)) }, () => { writeWithDiagnostics(lines(2000)) })
  // A quadratic pass takes 64 times as long.
  expect(ratio).toBeLessThan(24)
})

it('keeps the spelling that the clause cases state for the format of a source', () => {
  expect(formatWithDiagnostics(':: x\n: \r').source).toBe(':: x\n: \r\n')
  expect(formatWithDiagnostics('- [ ] \r').source).toBe('- [ ] \r\n')
  expect(format('- %%\n- a\n')).toBe('- %%\n- a\n')
})
