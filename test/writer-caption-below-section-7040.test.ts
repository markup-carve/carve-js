// C2-W-117: a caption below a lost block has the reports that it has outside of it, and an attribute line in front of an empty
// line is reported behind another lost block too (carve-js#7040).
import { describe, expect, it } from 'vitest'
import type { Block, CaptionNode, DocumentNode, Inline, ParagraphNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft = (): Inline => ({ type: 'soft_break' })
const ruby = (): Inline => ({ type: 'ruby', pairs: [] })
const comment = (): Inline => ({ type: 'comment', form: 'line', value: 'q' })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const paragraph = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', children })
const named = (...children: Inline[]): ParagraphNode => ({ type: 'paragraph', attrs: { id: 'x' }, children })
const section = (...children: Block[]): Block => ({ type: 'section', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const item = (...children: Block[]): Block =>
  ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children }] })
const note = (...children: Block[]): Top => ({ type: 'footnote', namespace: 'footnote', key: 'n', children })
const caption = (...children: ParagraphNode[]): CaptionNode => ({ type: 'caption', children })
const table = (...children: ParagraphNode[]): Block => ({
  type: 'table', columns: [{ type: 'table_column' }], caption: caption(...children),
  children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
    { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [text('a')] }] }] }] }],
})

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children })
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure ${path}`)

/** The reports of the caption of the table at `path`, from there on. */
const inCaption = (reports: readonly string[], path: string): string[] =>
  reports.filter((report) => report.includes(` ${path}/caption`)).map((report) => report.replace(path, ''))

describe('a table caption below a section', () => {
  it('has its lost attributes and its last break reported', () => {
    const content = (): ParagraphNode => named(soft(), comment(), soft())
    expect(write(table(content()))).toEqual(['| a |\n^ %% q\n', ['field /0/caption/0/attrs', ...lost('/0/caption/0/0', '/0/caption/0/2')]])
    expect(write(section(table(content())))).toEqual(['| a |\n^ %% q\n',
      ['structure /0', 'field /0/0/caption/0/attrs', ...lost('/0/0/caption/0/0', '/0/0/caption/0/2')]])
  })

  it('is reported where it reads back as a paragraph', () => {
    const content = (): ParagraphNode => paragraph(soft(), ruby(), soft(), text('b'), soft())
    const outside = write(table(content()))
    expect(outside[0]).toBe('| a |\n^\n  b\n')
    expect(inCaption(outside[1], '/0')).toEqual(lost('/caption', '/caption/0/0', '/caption/0/1', '/caption/0/4'))
    expect(write(section(table(content())))).toEqual(['| a |\n^\n  b\n',
      lost('/0', '/0/0/caption', '/0/0/caption/0/0', '/0/0/caption/0/1', '/0/0/caption/0/4')])
  })

  it('leaves the reports of the blocks behind it', () => {
    const code: Block = { type: 'code_block', value: 'x\n', caption: caption(paragraph(text('b'), soft())) }
    const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
    // The line feed in the text reads back as one more soft break, which does not stand for the lost one of the last heading.
    expect(write(section(code), heading(text('c\nd')), heading(ruby(), soft()))[1])
      .toEqual([...lost('/0', '/0/0/caption/0/1'), 'field /1/0/value', ...lost('/2/0', '/2/1')])
  })

  it('has the same reports as outside of it, also in other blocks', () => {
    const contents: (() => ParagraphNode[])[] = [
      () => [named(text('b'))], () => [paragraph(comment(), soft())], () => [paragraph(ruby())], () => [paragraph(ruby(), text('\r'))],
      () => [named(text('b\r'), soft())], () => [paragraph(caps(soft()), text('*k*'))],
      () => [named(text('\n'), text('b\r'), soft())], () => [paragraph(text('# h'), { type: 'emphasis', children: [text('x'), soft()] })],
      () => [paragraph(text('a')), named(comment(), text('b'))], () => [named(text('b'), text('{#z}'))],
    ]
    const holders: [(...children: Block[]) => Block, string][] =
      [[quote, '/0/0'], [item, '/0/0/0'], [(...children) => ({ type: 'div', children }), '/0/0']]
    for (const content of contents) {
      const top = write(table(...content()))
      const below = write(section(table(...content())))
      expect(below[0]).toBe(top[0])
      expect(inCaption(below[1], '/0/0')).toEqual(inCaption(top[1], '/0'))
      for (const [hold, path] of holders) {
        const held = write(hold(table(...content())))
        const heldBelow = write(hold(section(table(...content()))))
        expect(heldBelow[0]).toBe(held[0])
        expect(inCaption(heldBelow[1], `${path}/0`)).toEqual(inCaption(held[1], path))
      }
    }
  })

  it('is reported beside others, each at its own place, and in the fallback of an extension', () => {
    expect(write(section(table(named(text('b'))), table(paragraph(text('c'))), table(named(text('d')))))[1])
      .toEqual(['structure /0', 'field /0/0/caption/0/attrs', 'field /0/2/caption/0/attrs'])
    const extension: Block = { type: 'block_extension', name: 'x.y', version: '1', children: [], fallback: [table(named(text('b')))] }
    const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [extension],
      extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }] })
    expect(source).toBe('| a |\n^ b\n')
    expect(diagnostics.map(({ path }) => path?.replaceAll('/children', ''))).toEqual(['/0', '/0/fallback/0/caption/0/attrs'])
  })

  it('has no report where nothing in it is lost', () => {
    expect(write(section(table(paragraph(text('b c')))))).toEqual(['| a |\n^ b c\n', lost('/0')])
    expect(write(section(table(paragraph(text('b'), { type: 'strong', children: [text('c')] }))))[1]).toEqual(lost('/0'))
  })

  it('is reported below the captions of other blocks', () => {
    const content = (): CaptionNode => caption(named(text('b')))
    expect(write(section({ type: 'block_quote', caption: content(), children: [paragraph(text('w'))] })))
      .toEqual(['> w\n^ b\n', ['structure /0', 'field /0/0/caption/0/attrs']])
    expect(write(section({ type: 'code_block', value: 'x\n', caption: content() })))
      .toEqual(['```\nx\n```\n^ b\n', ['structure /0', 'field /0/0/caption/0/attrs']])
  })

  it('has no report for the line ends that a hardbreaks div keeps', () => {
    const hard: Inline = { type: 'hard_break' }
    const code = (...children: Inline[]): Block => ({ type: 'code_block', value: 'x\n', caption: caption(paragraph(...children)) })
    const div = (...children: Block[]): Block => ({ type: 'div', attrs: { classes: ['hardbreaks'] }, children })
    const content = [comment(), hard, text('b')]
    const [source, reports] = write(div(section(code(...content))))
    expect(parse(source).children[0]).toMatchObject({ children: [{ caption: { children: [{ children: content }] } }] })
    expect(reports).toEqual(lost('/0/0'))
    expect(write(div(section(quote(section(code(...content))))))[1]).toEqual(lost('/0/0', '/0/0/0/0'))
    // A soft break gives the div its other form.
    const mixed = [text('a'), soft(), ...content]
    expect(inCaption(write(div(section(code(...mixed))))[1], '/0/0/0')).toEqual(inCaption(write(div(code(...mixed)))[1], '/0/0'))
  })

  it('keeps the reports of a caption that splits, where the write alone names the document', () => {
    const code = (...children: Inline[]): Block => ({ type: 'code_block', value: 'x\n', caption: caption(paragraph(...children)) })
    expect(write(section(code(text('a\n\nb'), soft(), comment(), text('w'))))).toEqual(['```\nx\n```\n^ a\n\n  b\n%% qw\n',
      ['structure /0', 'field /0/0/caption/0/0/value', 'structure /0/0/caption/0/2', 'field /0/0/caption/0/3/value']])
    const emphasis: Inline = { type: 'emphasis', children: [text('a\n\nb'), soft(), comment()] }
    const [, reports] = write(section(code(emphasis, text('w'))))
    expect(reports).toContain('field /0/0/caption/0/0/2/value')
    expect(reports).toContain('field /0/0/caption/0/1/value')
  })

  it('names a lost CR behind a split text, which outside of the section only the report of the document covers', () => {
    const content = (): ParagraphNode => paragraph(text('b\n\nc'), text('\r'))
    expect(write(table(content()))[1]).toEqual(['structure ', 'field /0/caption/0/0/value'])
    expect(write(section(table(content())))[1]).toEqual(['structure /0', 'field /0/0/caption/0/0/value', 'field /0/0/caption/0/1/value'])
  })

  it('names a node once that two captions share', () => {
    const code = (shared: CaptionNode): Block => ({ type: 'code_block', value: 'x\n', caption: shared })
    const whole = caption(named(text('a')))
    expect(write(section(code(whole), code(whole)))[1]).toEqual(['structure /0', 'field /0/0/caption/0/attrs'])
    const shared = text('b\r')
    expect(write(section(code(caption(paragraph(shared))), code(caption(paragraph(shared)))))[1])
      .toEqual(['structure /0', 'field /0/0/caption/0/0/value'])
  })

  it('names a text once that is written as one with the space behind it', () => {
    const code = (value: string): Block =>
      ({ type: 'code_block', value: 'x\n', caption: caption(paragraph(text(value), { type: 'non_breaking_space' })) })
    for (const value of ['a\nb', 'b\n\nc']) {
      const below = write(section(code(value)))[1]
      expect(below.filter((report) => report === 'field /0/0/caption/0/0/value')).toHaveLength(1)
      expect(inCaption(below, '/0/0')).toEqual(inCaption(write(code(value))[1], '/0'))
    }
  })
})

describe('an attribute line in front of an empty line behind a lost block', () => {
  it('is reported in a quote behind a paragraph of a comment in small caps', () => {
    const blocks = (): Block[] => [named(caps(comment())), named(caps(soft()), text('b'))]
    expect(write(...blocks())).toEqual(['{#x}\n%% q\n\n{#x}\n\nb\n',
      ['field /0/attrs', 'structure /0/0', 'field /1/attrs', 'structure /1/0']])
    const [source, reports] = write(quote(...blocks()))
    expect(source).toBe('> {#x}\n> %% q\n>\n> {#x}\n>\n> b\n')
    expect(reports).toEqual(['field /0/0/attrs', 'structure /0/0/0', 'field /0/1/attrs', 'structure /0/1/0'])
    expect(parse(source).children[0]).toMatchObject({ children: [{}, { type: 'comment' }, { children: [{ value: '{#x}' }] }, { children: [{ value: 'b' }] }] })
  })

  it('is reported in a footnote behind a heading of one CR', () => {
    const heading: Block = { type: 'heading', level: 1, children: [text('\r')] }
    const [source, reports] = write(note(heading, named(text('\n'), text('b'))))
    expect(source).toBe('[^n]: = \r\n\n  {#x}\n\n  b\n')
    expect(reports).toContain('field /0/1/attrs')
  })

  it('is reported beside other blocks with the same attributes and a code line that looks like them', () => {
    const classed = <T extends Block>(block: T): T => ({ ...block, attrs: { classes: ['c'] } })
    const heading: Block = { type: 'heading', level: 1, children: [text('\r')] }
    const blank = (): Block => classed(paragraph(text('\n'), text('b')))
    const code: Block = { type: 'code_block', value: '{.c}\n\nx\n' }
    expect(write(note(heading, blank(), classed({ type: 'heading', level: 1, children: [text('h')] })))[1]).toContain('field /0/1/attrs')
    expect(write(note(heading, blank(), code))[1]).toContain('field /0/1/attrs')
    expect(write(note(heading, code, blank()))[1]).toContain('field /0/2/attrs')
    // The code line stands in front of an empty line, the attribute line does not.
    expect(write(note(heading, code, classed(paragraph(text('b')))))[1]).not.toContain('field /0/2/attrs')
  })

  it('is not reported where the written line has content', () => {
    // The breaks that open the note are left out, so the attribute line stands in front of `b`.
    expect(write(note(named(text('\n'), text('b'))))).toEqual(['[^n]: {#x}\n  b\n', ['field /0/0/0/value']])
    const heading: Block = { type: 'heading', level: 1, children: [text('\r')] }
    expect(write(quote(heading, named(text('b'))))[1]).toEqual(lost('/0/0'))
    const [source, reports] = write(quote(paragraph(text('w'), soft()), named(soft(), text('\r'), text('\r'))))
    expect(source).toContain('> {#x}\n> \r\r\n')
    expect(reports).not.toContain('field /0/1/attrs')
  })
})
