// C2-W-057, C2-W-117: a heading with no content is left out and reported, as its marker alone reads back as text.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { usedExtensions } from './support/tree.ts'

type Top = DocumentNode['children'][number]

const text = (value: string): Inline => ({ type: 'text', value })
const soft = (): Inline => ({ type: 'soft_break' })
const ruby = (): Inline => ({ type: 'ruby', pairs: [] })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const extension = (...fallback: Inline[]): Inline => ({ type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const heading = (...children: Inline[]): Block => ({ type: 'heading', level: 1, children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const note = (...children: Block[]): Top => ({ type: 'footnote', namespace: 'footnote', key: 'n', children })
const d = (): Block => paragraph(text('d'))

/** The source, and the code and path of each loss without `children`. */
function write(...children: Top[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children,
    extensions: usedExtensions([{ name: 'a.b', version: '1', required: false, slots: [] }], children),
  })
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path!.replaceAll('/children', '')}`)]
}

const lost = (...paths: string[]): string[] => paths.map((path) => `structure ${path}`)

const CONTENTS: Record<string, () => Inline[]> = {
  'a ruby without pairs': () => [ruby()],
  'two of them': () => [ruby(), ruby()],
  'a ruby and a blank': () => [ruby(), text(' ')],
  'a ruby and a soft break': () => [ruby(), soft()],
  'a soft break and a ruby': () => [soft(), ruby()],
  'a ruby in small caps': () => [caps(ruby())],
  'an abbreviation without a key': () => [{ type: 'abbreviation', namespace: 'abbr', key: '' }],
  'a citation group without a source': () => [{ type: 'citation_group', children: [], raw: '' }],
  'a line feed': () => [text('\n')],
  'a line feed and a soft break': () => [text('\n'), soft()],
}

describe('a heading without content', () => {
  for (const [name, content] of Object.entries(CONTENTS)) {
    it(`is left out with ${name}, and has the one report`, () => {
      expect(write(heading(...content()), d())).toEqual(['d\n', lost('/0')])
      expect(write(d(), heading(...content()))).toEqual(['d\n', lost('/1')])
      expect(write(quote(heading(...content()), d()))).toEqual(['> d\n', lost('/0/0')])
      expect(write(quote(heading(...content())), d())).toEqual(['>\n\nd\n', lost('/0/0')])
      expect(write({ type: 'div', children: [heading(...content()), d()] })).toEqual([':::\nd\n:::\n', lost('/0/0')])
      expect(write(note(heading(...content()), d()))).toEqual(['[^n]: d\n', lost('/0/0')])
    })
  }

  it('takes its attributes with it', () => {
    expect(write({ ...heading(ruby()), attrs: { id: 'x' } }, d())).toEqual(['d\n', lost('/0')])
  })

  it('leaves the footnote that holds nothing else empty, which is reported (C2-W-057)', () => {
    expect(write(note(heading(ruby())))).toEqual(['[^n]:\n', lost('/0', '/0/0')])
  })

  it('has a report for an extension in it and for what the fallback of that holds', () => {
    expect(write(heading(extension(ruby())), d())).toEqual(['d\n', lost('/0', '/0/0', '/0/0/fallback/0')])
    expect(write(heading(extension(soft())), d())).toEqual(['d\n', lost('/0', '/0/0', '/0/0/fallback/0')])
    expect(write(heading(extension(caps(ruby()))), d()))
      .toEqual(['d\n', lost('/0', '/0/0', '/0/0/fallback/0', '/0/0/fallback/0/0')])
  })

  it('is left out in the fallback of an extension whose source cannot be written (C2-X-023)', () => {
    const refused = (...fallback: Block[]): Block => ({ type: 'block_extension', name: 'a.b', version: '1', children: [],
      source: { form: 'leaf', name: 'x', body: ']' }, fallback })
    expect(write(refused(heading(ruby()), d()))).toEqual(['d\n', lost('/0', '/0/fallback/0')])
    expect(write(heading(ruby()), refused(heading(ruby()), d()))).toEqual(['d\n', lost('/0', '/1', '/1/fallback/0')])
    expect(write(quote(refused(paragraph(text('c')), heading(ruby()), d()))))
      .toEqual(['> c\n>\n> d\n', lost('/0/0', '/0/0/fallback/1')])
    expect(write(note(refused(heading(ruby()))))).toEqual(['[^n]:\n', lost('/0', '/0/0', '/0/0/fallback/0')])
  })

  it('is left out where the source of an extension in it cannot be written', () => {
    const inline: Inline = { type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback: [ruby()],
      source: { form: 'inline', name: 'x', body: ']' } }
    expect(write(heading(inline), d())).toEqual(['d\n', lost('/0', '/0/0', '/0/0/fallback/0')])
  })

  it('has a report for each field that a text in it cannot carry', () => {
    const blank = (): Inline => ({ type: 'text', value: ' ', attrs: { id: 'k' }, dir: 'rtl' })
    const fields = (path: string): string[] => [`field ${path}/attrs`, `field ${path}/dir`]
    expect(write(heading(blank()), d())).toEqual(['d\n', [...lost('/0'), ...fields('/0/0')]])
    expect(write(heading(ruby(), caps(blank())), d())).toEqual(['d\n', [...lost('/0'), ...fields('/0/1/0')]])
    expect(write(heading(extension(ruby(), blank())), d()))
      .toEqual(['d\n', [...lost('/0', '/0/0', '/0/0/fallback/0'), ...fields('/0/0/fallback/1')]])
    const group: Inline = { type: 'citation_group', raw: '', children: [], metadata: { title: [{ type: 'text', value: 'm', dir: 'rtl' }] } }
    expect(write(heading(group), d())).toEqual(['d\n', lost('/0')])
    // Nothing is written of the children beside a fallback, so the loss of the extension covers them.
    expect(write(heading({ ...extension(ruby()), children: [blank()] } as Inline), d()))
      .toEqual(['d\n', lost('/0', '/0/0', '/0/0/fallback/0')])
  })

  it('has a report for the field of a non-breaking space in it', () => {
    const prefix: Inline[] = [{ type: 'non_breaking_space', attrs: { id: 'k' } }]
    const group: Inline = { type: 'citation_group', raw: '', children: [{ type: 'citation', namespace: 'citation', key: 'k', prefix }] }
    expect(write(heading(group), d())).toEqual(['d\n', [...lost('/0'), 'field /0/0/0/prefix/0/attrs']])
  })

  describe.each([['a ruby without pairs', (): Block => heading(ruby())], ['no children', (): Block => heading()]])('with %s', (_, empty) => {
    const code = (): Block => ({ type: 'code_block', value: 'x\n' })
    const comment = (): Block => ({ type: 'comment', form: 'line', value: 'c' })
    const list = (...children: Block[]): Block => ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children }] })

    it('has no place among the blocks of a tight item (C2-W-018)', () => {
      expect(write(list(d(), empty(), list(d())))).toEqual(['- d\n  - d\n', lost('/0/0/1')])
      expect(write(list(empty(), d(), list(d())))).toEqual(['- d\n  - d\n', lost('/0/0/0')])
    })

    it('has no place between a list and a comment line that ends its fence (C2-W-123)', () => {
      expect(write(list(code()), empty(), comment())).toEqual(['- ```\n  x\n%% c\n', lost('/1')])
      expect(write(list(code(), empty()), comment())).toEqual(['- ```\n  x\n%% c\n', lost('/0/0/1')])
    })

    it('leaves no attribute line above a comment in front of it (C2-W-122)', () => {
      expect(write(list(d()), comment(), { ...empty(), attrs: { id: 'z' } } as Block, d()))
        .toEqual(['- d\n\n%% c\n\nd\n', lost('/1', '/2')])
    })

    it('leaves the frontmatter behind it on line 1 (C2-B-161)', () => {
      expect(write(empty(), { type: 'frontmatter', format: 'yaml', value: 'a: b\n' }, d()))
        .toEqual(['---\na: b\n---\n\nd\n', lost('/0')])
    })

    it('moves the reports of the blocks behind it to their own places', () => {
      expect(write(empty(), quote(empty(), paragraph(ruby(), text('a'))))).toEqual(['> a\n', lost('/0', '/1/0', '/1/1/0')])
    })
  })

  // C2-W-124: the marker in front of a CR alone reads back as text, so the heading is lost as well, but not left out.
  it('is not one with a ruby beside a text, a comment or a CR', () => {
    expect(write(heading(ruby(), text('a')), d())).toEqual(['= a\n\nd\n', lost('/0/0')])
    expect(write(heading(ruby(), { type: 'comment', form: 'braced', value: 'c' }), d())).toEqual(['= {% c %}\n\nd\n', lost('/0/0')])
    expect(write(heading(ruby(), text('\r')), d())).toEqual(['= \r\n\nd\n', ['structure /0', 'structure /0/0', 'field /0/1/value']])
  })
})

it('reports a lost id in a table caption behind it in a quote (CC-9560)', () => {
  const table: Block = {
    type: 'table', columns: [{ type: 'table_column' }],
    caption: { type: 'caption', children: [{ type: 'paragraph', attrs: { id: 'x' }, children: [text('b')] }] },
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
      { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [text('a')] }] }] }] }],
  }
  expect(write(quote(heading(ruby()), table))).toEqual(['> | a |\n> ^ b\n', ['structure /0/0', 'field /0/1/caption/0/attrs']])
})
