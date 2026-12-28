// C2-W-057, C2-W-117: a ruby without pairs writes nothing, so beside a lone CR it leaves a body empty (carve#8959, #7033).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline, ListItemNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const cr = text('\r')
const ruby: Inline = { type: 'ruby', pairs: [] }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const named = (...children: Inline[]): Block => ({ type: 'paragraph', attrs: { id: 'x' }, children })
const section = (...children: Block[]): Block => ({ type: 'section', children })
const item = (...children: Block[]): ListItemNode => ({ type: 'list_item', children })
const list = (...children: ListItemNode[]): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children })
const note = (...children: Block[]): Top => ({ type: 'footnote', namespace: 'footnote', key: 'n', children })
const a = paragraph(text('a'))

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure ${path}`)
const KEPT = '[^n]: {#x}\n  \r\n'

describe('a ruby without pairs', () => {
  it('leaves an item empty, alone and on either side of a CR', () => {
    expect(write(list(item(paragraph(ruby, cr)), item(a)))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0', '/0/0/0/1')])
    expect(write(list(item(paragraph(cr, ruby)), item(a)))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0', '/0/0/0/1')])
    expect(write(list(item(paragraph(ruby)), item(a)))).toEqual(['- %%\n- a\n', lost('/0/0', '/0/0/0/0')])
  })

  it('leaves a term and a description empty', () => {
    expect(write({ type: 'definition_list', children: [{ type: 'definition_term', children: [ruby, cr] },
      { type: 'definition_description', children: [paragraph(ruby, cr)] }] })[0]).toBe(':: %%\n: %%\n')
  })

  it('is left out with its line in front of other content', () => {
    expect(write(note(paragraph(ruby, cr), a))).toEqual(['[^n]: a\n', lost('/0/0', '/0/0/0', '/0/0/1')])
    expect(write(note(paragraph(ruby), a))).toEqual(['[^n]: a\n', lost('/0/0', '/0/0/0')])
    expect(write(list(item(paragraph(ruby, soft, text('b'))), item(a)))).toEqual(['- b\n- a\n', lost('/0/0/0/0', '/0/0/0/1')])
  })

  it('counts as nothing in small caps too', () => {
    expect(write(list(item(paragraph({ type: 'small_caps', children: [ruby] }, cr)), item(a)))[0]).toBe('- %%\n- a\n')
  })

  it('takes the footnote that holds nothing else, which is reported', () => {
    expect(write(note(paragraph(ruby, cr)))).toEqual(['[^n]: \r\n', ['structure /0', 'structure /0/0/0', 'field /0/0/1/value']])
    expect(write(note(paragraph(ruby)))).toEqual(['[^n]:\n', lost('/0', '/0/0/0')])
  })

  it('stays in front of a CR that content follows', () => {
    expect(write(list(item(paragraph(ruby, text('\rb'))), item(a)))).toEqual(['- \rb\n- a\n', lost('/0/0/0/0')])
  })
})

describe('an attribute line in front of a CR', () => {
  it('keeps the footnote beside a paragraph of an empty ruby', () => {
    const fields = (path: string): string[] => [`field ${path}/attrs`, `field ${path}/0/value`]
    expect(write(note(named(cr), paragraph(ruby)))).toEqual([KEPT, [...fields('/0/0'), ...lost('/0/1/0')]])
    expect(write(note(paragraph(ruby), named(cr)))).toEqual([KEPT, [...lost('/0/0', '/0/0/0'), ...fields('/0/1')]])
    expect(write(note(named(ruby, cr)))).toEqual([KEPT, ['field /0/0/attrs', 'structure /0/0/0', 'field /0/0/1/value']])
    expect(parse(KEPT).children).toMatchObject([{ type: 'footnote' }])
  })

  it('keeps the footnote in front of a ruby alone, which is not reported', () => {
    expect(write(note(named(ruby)))).toEqual(['[^n]: {#x}\n', ['field /0/0/attrs', 'structure /0/0/0']])
    expect(parse('[^n]: {#x}\n').children).toMatchObject([{ type: 'footnote' }])
  })

  it('keeps the footnote in front of a line break where nothing else does', () => {
    expect(write(note(named(soft), paragraph(ruby)))).toEqual(['[^n]: {#x}\n', ['field /0/0/attrs', ...lost('/0/0/0', '/0/1/0')]])
    expect(write(note(paragraph(soft), named(soft)))).toEqual(['[^n]: {#x}\n',
      [...lost('/0/0', '/0/0/0'), 'field /0/1/attrs', ...lost('/0/1/0')]])
    expect(write(note(named(soft), named(text('\r'))))[0]).toBe(KEPT)
    expect(write(note(named(text(''))))).toEqual(['[^n]: {#x}\n', ['field /0/0/attrs']])
    expect(write(note({ type: 'paragraph', lang: 'de', children: [text('')] }, paragraph(soft))))
      .toEqual(['[^n]: {:de}\n', ['field /0/0/lang', ...lost('/0/1/0')]])
    expect(write(note(named({ ...soft }, { ...soft }, text(' '))))).toEqual(['[^n]: {#x}\n', ['field /0/0/attrs', ...lost('/0/0/0', '/0/0/1')]])
    expect(write(note(named(text(' '))))).toEqual(['[^n]:\n', lost('/0', '/0/0')])
  })

  it('is reported in a section', () => {
    const below = (path: string): string[] => [`structure ${path}`, `field ${path}/0/attrs`, `field ${path}/0/0/value`]
    expect(write(note(section(named(cr))))).toEqual([KEPT, below('/0/0')])
    expect(write(note(section(named(cr), paragraph(ruby))))).toEqual([KEPT, [...below('/0/0'), 'structure /0/0/1/0']])
    expect(write(section(named(cr)))).toEqual(['{#x}\n\r\n', below('/0')])
    expect(write({ type: 'block_quote', children: [section(named(cr))] })).toEqual(['> {#x}\n> \r\n', below('/0/0')])
    expect(write(section(named(ruby)))).toEqual(['{#x}\n', ['structure /0', 'field /0/0/attrs', 'structure /0/0/0']])
  })

  it('is reported in a section with the breaks around the paragraph', () => {
    expect(write(note(section(named(text('\r'), soft)), paragraph(ruby)))).toEqual([KEPT,
      ['structure /0/0', 'field /0/0/0/attrs', 'field /0/0/0/0/value', ...lost('/0/0/0/1', '/0/1/0')]])
    expect(write(section(paragraph(text('b'), { type: 'soft_break' }, { type: 'soft_break' }))))
      .toEqual(['b\n', lost('/0', '/0/0/1', '/0/0/2')])
    expect(write(section(paragraph({ type: 'soft_break' }, text('b'))))).toEqual(['\nb\n', lost('/0', '/0/0/0')])
  })

  it('is reported in a section with the breaks of each blank line at the edges', () => {
    const caps: Inline = { type: 'small_caps', children: [text(' ')] }
    for (const blank of [ruby, caps]) {
      expect(write(section(paragraph({ ...soft }, blank, { ...soft }, text('b'))))[1])
        .toEqual(expect.arrayContaining(lost('/0', '/0/0/0', '/0/0/2')))
    }
    expect(write(section(paragraph({ ...soft }, text('\r'), { ...soft }, text('b')))))
      .toEqual(['\n\r\nb\n', [...lost('/0', '/0/0/0'), 'field /0/0/1/value', 'structure /0/0/2']])
    expect(write(section(paragraph(text('\r'), { ...soft }, text('b'))))).toEqual(['\r\nb\n', ['structure /0', 'field /0/0/0/value']])
    expect(write(section(paragraph(text('b'), { ...soft }, text('\r'))))).toEqual(['b\n\r\n', ['structure /0', 'field /0/0/2/value']])
  })

  it('is reported in a section without the breaks beside two texts of a CR on one line', () => {
    const crs = (): Inline[] => [text('\r'), text('\r')]
    expect(write(section(paragraph(...crs(), { ...soft }, text('b'))))).toEqual(['\r\r\nb\n', ['structure /0', 'field /0/0/1/value']])
    expect(write(section(paragraph(text('b'), { ...soft }, ...crs())))).toEqual(['b\n\r\r\n', ['structure /0', 'field /0/0/3/value']])
    expect(write(section(paragraph({ ...soft }, ...crs(), { ...soft }, text('b')))))
      .toEqual(['\n\r\r\nb\n', [...lost('/0', '/0/0/0'), 'field /0/0/1/value']])
  })

  it('is reported in a section in front of a comment that nothing follows', () => {
    const comment = (): Inline => ({ type: 'comment', form: 'line', value: 'q' })
    expect(write(section(named(comment())))).toEqual(['{#x}\n%% q\n', ['structure /0', 'field /0/0/attrs']])
    expect(write(section(named({ ...soft }, comment(), { ...soft })))).toEqual(['{#x}\n%% q\n',
      ['structure /0', 'field /0/0/attrs', ...lost('/0/0/0', '/0/0/2')]])
    expect(write(section(named(text(''), comment())))[1]).toContain('field /0/0/attrs')
    expect(write(section(named(ruby, comment())))[1]).toContain('field /0/0/attrs')
    expect(write(section(named(comment(), text('b'))))[1]).toContain('field /0/0/attrs')
    expect(write(section(named(comment(), { ...soft }, ruby, comment())))[1]).toContain('field /0/0/attrs')
    expect(write(section(named(comment(), { ...soft }, text('b'))))).toEqual(['{#x}\n%% q\nb\n', lost('/0')])
    expect(parse('{#x}\n%% q\nb\n').children).toMatchObject([{ type: 'comment' }, { type: 'paragraph', attrs: { id: 'x' } }])
  })

  it('is read line by line where small caps or a text hold the line breaks', () => {
    const comment = (): Inline => ({ type: 'comment', form: 'line', value: 'q' })
    const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
    const attrs = 'field /0/0/attrs'
    for (const kept of [[comment(), caps(text('b'), { ...soft }), text('b')], [comment(), caps({ ...soft }), text('b')],
      [comment(), text('\n'), text('b')], [caps(comment(), { ...soft }), text('b')]]) {
      const [source, reports] = write(section(named(...kept)))
      expect(parse(source).children).toMatchObject([{ type: 'comment' }, { type: 'paragraph', attrs: { id: 'x' } }])
      expect(reports).not.toContain(attrs)
      expect(write(named(...kept))[1]).not.toContain('field /0/attrs')
    }
    for (const lostLine of [[caps({ ...soft }), comment(), { ...soft }, text('b')], [comment(), caps({ ...soft }), { ...soft }, text('b')],
      [comment(), ruby, { ...soft }, caps(comment())], [text('\n'), comment(), { ...soft }, text('b')], [caps(comment())]]) {
      const [source, reports] = write(section(named(...lostLine)))
      expect(parse(source).children[0]).toMatchObject({ type: 'paragraph', children: [{ value: '{#x}' }] })
      expect(reports).toContain(attrs)
    }
  })

  it('is reported beside a lost heading and in the fallback of an extension', () => {
    const heading: Block = { type: 'heading', level: 1, children: [text('\r')] }
    expect(write(note(heading, named(cr)))[1]).toEqual(['structure /0/0', 'field /0/1/attrs', 'structure /0/1/0'])
    const extension: Block = { type: 'block_extension', name: 'x.y', version: '1', children: [], fallback: [named(cr)] }
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [note(extension)],
      extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] })
    expect(source).toBe(KEPT)
    expect(diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual(
      ['/0/0', '/0/0/fallback/0/attrs', '/0/0/fallback/0/0/value'])
  })

  it('is reported with its language, and in a section of a section', () => {
    const both = { ...named(cr), lang: 'de' } as Block
    expect(write(note(section(section(both))))).toEqual(['[^n]: {#x :de}\n  \r\n',
      ['structure /0/0', 'structure /0/0/0', 'field /0/0/0/0/attrs', 'field /0/0/0/0/lang', 'field /0/0/0/0/0/value']])
  })

  it('is no loss in a section where content follows on its first line', () => {
    expect(write(section(named(text('b'))))).toEqual(['{#x}\nb\n', lost('/0')])
    expect(write(section(named(text('\rb'))))).toEqual(['{#x}\n\rb\n', lost('/0')])
    expect(write(section(named(ruby, text('b'))))).toEqual(['{#x}\nb\n', lost('/0', '/0/0/0')])
  })
})
