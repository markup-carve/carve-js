import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children?: unknown[], more: Fields = {}): Fields =>
  ({ type, ...children === undefined ? {} : { children }, ...more })
const text = (value: string): Fields => node('text', undefined, { value })
const paragraph = (...children: unknown[]): Fields => node('paragraph', children)

const cell = (...children: unknown[]): Fields => node('table_cell', [node('cell_paragraph', children)], { header: false })
const body = (...cells: unknown[]): Fields => node('table_body', [node('table_row', cells)])

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

describe('a supplied tree with a loss', () => {
  it('C2-W-117: escapes a text that spells an extension behind a lost one of its name', () => {
    const extension = node('inline_extension', [text('c')], { name: 'k' })
    expect(written(paragraph(text('a\n\nb '), text('u'), extension, text(':k[a] b')))).toEqual(
      ['a\n\nb u:k[c]\\:k[a] b\n', ['field /children/0/children/0/value', 'structure /children/0/children/2']])
  })

  it('C2-W-117: escapes a text that spells a code span around another backtick run', () => {
    const link = node('link', [text('c')], { href: '#' })
    expect(written(paragraph(text('a\n\nb '), link, text('/a/'), text('`a``!`{.x}')))).toEqual(
      ['a\n\nb [c](#)\\/a/\\`a``!`\\{.x}\n', ['field /children/0/children/0/value']])
  })

  it('C2-W-117: escapes the backticks of two texts that take in the opener of a mark between them', () => {
    const term = node('definition_term', [text('`c`é 1. '), node('strong', [text('%% note{% x'), text('y %} `c`')])])
    const list = node('definition_list', [term, node('definition_description', [paragraph(text('a\n\nb '))])])
    expect(written(list)).toEqual([
      ':: \\`c\\`é 1. *%% note\\{% xy %} \\`c`*\n: a\n\n  b\n', ['field /children/0/children/1/children/0/children/0/value']])
  })

  it('C2-B-161, C2-W-018: takes a section that writes nothing for no block in front of the next one', () => {
    const front = node('frontmatter', undefined, { format: 'yaml', value: 'a: b\n' })
    const heading = node('heading', [], { level: 2 })
    expect(written(node('section', []), front, paragraph(text('d')))).toEqual(
      ['---\na: b\n---\n\nd\n', ['structure /children/0']])
    expect(written(node('section', [heading]), front, paragraph(text('d')))).toEqual(
      ['---\na: b\n---\n\nd\n', ['structure /children/0', 'structure /children/0/children/0']])
    const bullets = { marker: { kind: 'bullet', char: '-' }, spacing: 'tight' }
    const nested = node('list', [node('list_item', [paragraph(text('x'))])], bullets)
    const item = node('list_item', [paragraph(text('d')), node('section', []), nested])
    expect(written(node('list', [item], bullets))).toEqual(['- d\n  - x\n', ['structure /children/0/children/0/children/1']])
  })

  it('C2-W-136: writes the foot of a table over a count in its attributes', () => {
    const table = (value: string): Fields => node('table', [body(cell(text('b'))), node('table_foot', [])],
      { columns: [node('table_column')], attrs: { keyValues: [['footer-rows', value]] } })
    expect(written(table('1'))).toEqual(
      ['{footer-rows=0}\n| b |\n', ['field /children/0/attrs/keyValues/0', 'structure /children/0/children/1']])
    expect(written(table('x'))[0]).toBe('{footer-rows=x}\n| b |\n')
  })

  it('C2-W-067: keeps the space of a soft break in front of a hard break that ends the cell', () => {
    const table = node('table', [body(cell(node('soft_break'), node('hard_break')))], { columns: [node('table_column')] })
    expect(written(table)).toEqual(['|  \\  |\n', ['structure /children/0/children/0/children/0/children/0/children/0/children/0']])
  })

  it('C2-A-175, C2-W-088: gives a text in lost small caps the backslashes that it takes without them', () => {
    const caps = (value: string): Fields => node('small_caps', [text(value)])
    expect(written(paragraph(caps('*x* *')))).toEqual(['\\*x* *\n', ['structure /children/0/children/0']])
    expect(written(paragraph(caps('/a/ /')))).toEqual(['\\/a/ /\n', ['structure /children/0/children/0']])
    expect(written(paragraph(text('b '), caps('*x* *'), text(' c')))[0]).toBe('b \\*x* * c\n')
  })

  it('C2-W-117: gives a comment in front of a lost hard break no backslash', () => {
    const comment = node('comment', undefined, { form: 'line', value: 'c' })
    const block = (...children: unknown[]): Fields => node('div', [paragraph(...children)], { attrs: { classes: ['hardbreaks'] } })
    const source = '::: \\\n%% c\n:::\n'
    expect(written(block(comment, node('hard_break')))[0]).toBe(source)
    expect(written(block(comment, text(''), node('hard_break')))).toEqual(
      [source, ['structure /children/0/children/0/children/0', 'structure /children/0/children/0/children/2']])
  })

  it('C2-W-117: keeps an extension whose source holds a backtick behind those of a text', () => {
    const extension = node('inline_extension', [], { name: 'a.b', version: '1', fallback: [text('q')],
      source: { form: 'inline', name: 'wiki', body: '`c`' } })
    const document = { type: 'document', astVersion: '3.0', extensions: [{ name: 'a.b', version: '1', required: false, slots: [] }],
      children: [paragraph(text('a\n\nb'), text(' and `c`'), extension)] } as unknown as DocumentNode
    const { source, diagnostics } = writeWithDiagnostics(document)
    expect(source).toBe('a\n\nb and \\`c\\`:wiki[`c`]\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value'])
  })

  it('C2-W-117: keeps the block of an extension whose class holds a line end', () => {
    const extension = node('block_extension', [], { name: 'foo.x', version: '1', fallback: [], attrs: { classes: ['a\r\nb'] },
      source: { form: 'leaf', name: 'foo', body: 'q' } })
    const document = { type: 'document', astVersion: '3.0', extensions: [{ name: 'foo.x', version: '1', required: false, slots: [] }],
      children: [extension] } as unknown as DocumentNode
    const { source, diagnostics } = writeWithDiagnostics(document)
    expect(source).toBe('::foo[q]{class="a\r b"}\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/attrs'])
  })

  it.each([['a %% z', '[a][]\\ |\n+ [z][]q'], ['a]z', '[a][]\\ |\n+ [z][]q'], ['a\\]z', '[a][a\\]z]\\ |\n+ [z][a\\]z]q'], ['a z', '[a][a z]\\ |\n+ [z][a z]q']])(
    'C2-W-067, C2-W-117: keeps the text behind a split reference with the key %j', (key, spelled) => {
      const link = node('link', [text('a'), node('hard_break'), text('z')], { refForm: 'collapsed', key, namespace: 'link', href: '/u' })
      const { source } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', extensions: [], children: [
        node('table', [body(cell(link, text('q')))], { columns: [node('table_column')] }),
        node('link_reference_definition', undefined, { key, href: '/u', namespace: 'link' }),
      ] } as unknown as DocumentNode)
      expect(source).toBe(`| ${spelled} |\n\n[${key}]: /u\n`)
    })

  it('C2-W-117: takes the name of a tag for no column mark', () => {
    const table = (first: Fields): Fields => node('table', [body(cell(first), node('table_cell', [node('cell_paragraph', [text('x')])], { header: false, colspan: 2 }),
      node('table_cell', [], { header: false, span: 'colspan' }), cell(text('<')))], { columns: Array.from({ length: 4 }, () => node('table_column')) })
    const at = '/children/0/children/0/children/0/children/0/children/0/children/0'
    expect(written(table(node('tag', undefined, { name: '<' })))).toEqual(['| #< | x | < | \\< |\n', [`structure ${at}`]])
  })

  it('C2-W-117: reports the language of a first term at the term alone', () => {
    const list = (fields: Fields): Fields => node('definition_list', [node('definition_term', [text('t')], { lang: 'de' }),
      node('definition_description', [paragraph(text('x'))])], fields)
    expect(written(list({}))).toEqual(['{:de}\n:: t\n: x\n', ['field /children/0/children/0/lang']])
    expect(written(list({ lang: 'fr' }))).toEqual(
      ['{:fr}\n{:de}\n:: t\n: x\n', ['field /children/0/lang', 'field /children/0/children/0/lang']])
  })

  it('C2-L-036: writes no line for a comment in a table without rows', () => {
    const comment = node('comment', undefined, { form: 'braced', value: 'c' })
    const table = node('table', [node('table_body', [comment])], { columns: [node('table_column')] })
    expect(written(table)[0]).toBe('{table body-rows=0}\n```csv\n```\n')
  })

  it('C2-W-117, C2-W-124: reports only the math that a line feed of its value splits in a line block', () => {
    const math = node('math', undefined, { value: 'c\nd', display: false })
    const line = (...children: unknown[]): Fields => node('line_block', [node('line', children)])
    const mark = node('emphasis', [text('y')])
    expect(written(line(math, mark))).toEqual(['::: |\n$`c\nd`/y/\n:::\n', ['structure /children/0/children/0/children/0']])
    expect(written(line(mark, math, mark))[1]).toContain('structure /children/0/children/0/children/1')
  })

  it('C2-W-117, C2-L-036: compares the bodies behind a lost comment with their own in the source', () => {
    const comment = node('comment', undefined, { form: 'braced', value: 'c' })
    const table = node('table', [comment, node('table_body', [], { rowHeadColumns: 1 }), node('table_body', [], { rowHeadColumns: 2 })],
      { columns: [node('table_column')] })
    expect(written(table)).toEqual(['{table body-rows=0,0 body-header-cols=1,2}\n```csv\n```\n',
      ['field /children/0/columns', 'structure /children/0/children/0']])
  })

  it('C2-W-117: reports only the changed text where a block with stray backticks is written again', () => {
    const key = node('inline_extension', [text('c')], { name: 'k' })
    const comment = node('comment', undefined, { form: 'braced', value: 'c' })
    const block = paragraph(text('!['), node('span', [key, text('``'), key, comment], { attrs: { classes: ['x'] } }),
      node('superscript', [comment, key, text('`c`')]), text('`\0'))
    expect(written(block)[1]).toEqual(['field /children/0/children/3/value'])
  })
})
