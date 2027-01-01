import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children?: unknown[], more: Fields = {}): Fields =>
  ({ type, ...children === undefined ? {} : { children }, ...more })
const text = (value: string, more: Fields = {}): Fields => node('text', undefined, { value, ...more })
const comment = (form: 'line' | 'braced', value: string): Fields => node('comment', undefined, { form, value })
const paragraph = (...children: unknown[]): Fields => node('paragraph', children)
const strong = (...children: unknown[]): Fields => node('strong', children)
const soft = node('soft_break')
const classed = { attrs: { classes: ['a b'] } }

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

const table = (content: Fields[]): Fields => node('table', [node('table_body', [node('table_row', [
  node('table_cell', [node('cell_paragraph', content)], { header: false })])])], { columns: [node('table_column')] })

describe('a supplied tree', () => {
  it('C2-W-040: takes a space behind the last comment of a title, also in front of an empty text', () => {
    const div = node('div', [paragraph(text('i'))], { attrs: { classes: ['tip'] }, title: [comment('line', 'b\\'), text('')] })
    expect(written(div)[0]).toBe('{.tip}\n::: "%% b\\ "\ni\n:::\n')
  })

  it('C2-W-117: keeps the escapes behind a mark that a blank line in a text splits', () => {
    const losses = ['structure /children/0/children/0', 'field /children/0/children/0/children/0/value']
    expect(written(paragraph(strong(text('a\n\nb')), text(' *x*')))).toEqual(['*a\n\nb* \\*x*\n', losses])
    expect(written(paragraph(strong(text('a\n\nb')), text(' @bob')))).toEqual(['*a\n\nb* \\@bob\n', losses])
  })

  it('C2-W-117: adds no line of a line block for a soft break at the end of a line', () => {
    const block = node('line_block', [node('line', [text('a'), soft]), node('line', [text('b')])])
    expect(written(block)).toEqual(['::: |\na\nb\n:::\n', ['structure /children/0/children/0/children/1']])
  })

  it('C2-W-022, C2-W-151: writes a no-break space in front of what ends the line unwritten as U+00A0', () => {
    const space = node('non_breaking_space')
    const caps = node('small_caps', [text(' ')])
    const losses = ['structure /children/0/children/1', 'structure /children/0/children/2']
    expect(written(paragraph(text('a'), space, caps))).toEqual(['a\u00A0\n', losses])
    expect(written(node('line_block', [node('line', [text('a'), space, text('', { lang: 'de' })])]))).toEqual(
      ['::: |\na\u00A0\n:::\n', ['structure /children/0/children/0/children/1', 'field /children/0/children/0/children/2/lang']])
  })

  it('C2-W-116, C2-W-124: leaves out a mark around a ruby without pairs and reports both', () => {
    expect(written(paragraph(text('b '), strong(node('ruby', undefined, { pairs: [] })), text(' c')))).toEqual(
      ['b  c\n', ['structure /children/0/children/1', 'structure /children/0/children/1/children/0']])
  })

  it('C2-W-117: reports the direction of a paragraph beside the loss of its content', () => {
    expect(written({ ...paragraph(comment('line', 'k')), dir: 'rtl' })).toEqual(
      ['%% k\n', ['field /children/0/dir', 'structure /children/0/children/0']])
    expect(written({ ...paragraph(text('')), dir: 'rtl' })[1]).toEqual(['field /children/0/dir', 'structure /children/0/children/0'])
  })

  it('C2-W-117: reports a braced comment that a line comment in a mark takes in', () => {
    const mark = strong(comment('line', 'n'), comment('braced', 'c'), soft, text('x'))
    expect(written(paragraph(text('a\n\nb '), mark))[1]).toEqual(
      ['field /children/0/children/0/value', 'field /children/0/children/1/children/0/value', 'structure /children/0/children/1/children/1'])
    const apart = strong(comment('line', 'n'), soft, comment('braced', 'c'), text('x'))
    expect(written(paragraph(text('a\n\nb '), apart))[1]).not.toContain('structure /children/0/children/1/children/2')
  })

  it('C2-I-042, C2-W-117: reports a class with a space beside another loss', () => {
    const span = node('span', [text(']'), text('^[n]')], classed)
    const caption = node('caption', [paragraph(span, soft, text(' foo'))])
    expect(written(node('table', [], { columns: [], caption }))[1]).toEqual(
      ['field /children/0/caption/children/0/children/0/attrs', 'field /children/0/caption/children/0/children/2/value'])
  })

  it('C2-W-117: reports each loss once', () => {
    const cells = table([text(' a\0'), node('code', undefined, { value: 'x' })])
    const [, losses] = written(cells)
    expect(losses).toHaveLength(1)
    expect(new Set(losses).size).toBe(losses.length)
  })

  it.each([
    ['a text', text('\nx ')],
    ['a code span', node('code', undefined, { value: 'p\nq' })],
    ['a braced comment', comment('braced', 'p\nq')],
    ['the text of a mark', strong(text('p\nq'))],
    ['a break in a mark', strong(text('p'), soft, text('q'))],
    ['the text of an image', node('image', undefined, { src: '/u', alt: 'p\nq' })],
    ['a citation', node('citation_group', [], { raw: '[p\n@q]' })],
  ])('C2-W-117: takes the line of a line comment to end in %s', (_name, between) => {
    const content = [text('x '), comment('line', 'n'), between, comment('braced', 'c'), text('y')]
    const [source, losses] = written(paragraph(...content))
    expect(source).toMatch(/\n.*\{% c %\}y\n$/u)
    expect(losses).not.toEqual([])
    expect(losses).not.toContain('structure /children/0/children/3')
    // In a cell the line feed is a space.
    expect(written(table(content))[1]).toContain(`structure ${'/children/0'.repeat(5)}/children/3`)
  })

  it('C2-I-042, C2-W-117: reports no class with a carriage return, which reads back', () => {
    const lost = { ...paragraph(text('k')), dir: 'rtl' }
    const losses = (name: string): string[] => written({ ...paragraph(text('s')), attrs: { classes: [name] } }, lost)[1]
    expect(losses('a\rb')).toEqual(['field /children/1/dir'])
    for (const name of ['a b', 'a\tb', 'a\nb']) expect(losses(name)).toContain('field /children/0/attrs')
  })

  it('C2-W-117: reports each braced comment that no reading of the source gives back behind a line comment', () => {
    const line = comment('line', 'm')
    const parts = [text('a'), text('p\nq'), soft, line, comment('braced', 'k'), node('code', undefined, { value: 'p\nq' })]
    const contents = parts.flatMap((one) => [[one], ...parts.flatMap((two) => [[one, two], [one, two, line], [one, two, soft]])])
    const marks = [strong, (...inner: unknown[]): Fields => node('link', inner, { href: '/u' }),
      (...inner: unknown[]): Fields => node('span', [node('strong', inner)], { attrs: { classes: ['s'] } })]
    const wrong = marks.flatMap((mark) => contents.flatMap((content) => [[], [line], [line, text('x')]].flatMap((front) =>
      [[], [text('y')]].flatMap((between) => {
        const inner = [...front, mark(...content), ...between, comment('braced', 'last'), soft, text('z')]
        const [source, losses] = written(paragraph(text('a\n\nb '), strong(...inner)))
        const isKept = JSON.stringify(parse(source)).includes('"last"')
        const isReported = losses.includes(`structure /children/0/children/1/children/${inner.length - 3}`)
        return isKept === isReported ? [source] : []
      }))))
    expect(wrong).toEqual([])
  })
})
