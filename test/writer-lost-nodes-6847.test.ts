// No loss is silent, and each one stands at the node that did not read back (C2-W-117, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a\n\nb' }
const mark = (type: 'strong' | 'emphasis', ...children: Inline[]): Inline => ({ type, children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const quote = (...children: Block[]): Block => ({ type: 'block_quote', children })
const sign = (source: string, glyph: string, kind: string): Inline => ({ type: 'smart_punctuation', kind, source, glyph }) as Inline

const NODE = 'structure-unspellable /children/'
const FIELD = 'field-unspellable /children/'

function written(...children: Block[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a node whose source holds a blank line', () => {
  it.each<[string, Inline, string, string[]]>([
    ['a raw inline', raw, '`a\n\nb`{=html}', ['']],
    ['a symbol', { type: 'symbol', name: 'a\n\nb' }, ':a\n\nb:', ['']],
    ['an image with the line in its alt text', { type: 'image', src: 'u', alt: 'a\n\nb' }, '![a\n\nb](u)', ['']],
    ['an image with the line in its target', { type: 'image', src: 'a\n\nb', alt: 'x' }, '![x](a\n\nb)', ['']],
    ['a link', { type: 'link', href: 'a\n\nb', children: [text('q')] }, '[q](a\n\nb)', ['']],
    ['a mark around two soft breaks', mark('strong', text('a'), soft, soft, text('b')), '*a\n\nb*', ['/children/2']],
    ['a mark around such a mark', mark('emphasis', mark('strong', text('a'), soft, soft, text('b'))), '/*a\n\nb*/',
      ['/children/0/children/2']],
  ])('is reported, and its block is not: %s', (_, node, source, places) => {
    expect(written(quote(paragraph(text('x '), node)))).toEqual([`> x ${source}`.replaceAll('\n\n', '\n>\n> ') + '\n',
      places.map((place) => `${NODE}0/children/0/children/1${place}`)])
  })

  it('keeps the escapes of the text behind it', () => {
    expect(written(paragraph(raw, text(' *x*')))[0]).toBe('`a\n\nb`{=html} \\*x*\n')
  })

  it('is reported in a term', () => {
    expect(written({ type: 'definition_list', children: [{ type: 'definition_term', children: [raw] }] } as Block)[1])
      .toContain(`${NODE}0/children/0/children/0`)
  })

  it('leaves the nodes beside it without a report', () => {
    expect(written(paragraph(mark('emphasis', text('a')), raw, mark('strong', text('b')), text(' c')))[1])
      .toEqual([`${NODE}0/children/1`])
  })
})

it('names a text behind a blank line that reads back as a mark', () => {
  const [source, reports] = written(paragraph(text('a\n\nb'), text(' <===> ')), paragraph(text('c')))
  expect(reports).toEqual(source.includes('\\<') ? [`${FIELD}0/children/0/value`]
    : [`${FIELD}0/children/0/value`, `${FIELD}0/children/1/value`])
})

describe('signs without a text between them', () => {
  const unequal = sign('!=', '≠', 'not_equal')
  const arrow = sign('==>', '⇒', 'rightwards_double_arrow')

  it.each<[string, Inline[], string, string[]]>([
    ['two', [unequal, arrow], '!===>\n', [`${NODE}0/children/0`, `${NODE}0/children/1`]],
    ['two around an empty text', [unequal, text(''), arrow], '!===>\n',
      [`${NODE}0/children/0`, `${NODE}0/children/1`, `${NODE}0/children/2`]],
    ['the same beside another loss', [unequal, arrow, text('a\n\nb')], '!===>a\n\nb\n',
      [`${NODE}0/children/0`, `${NODE}0/children/1`, `${FIELD}0/children/2/value`]],
    ['two with a text between them', [unequal, text('a'), arrow], '!=a==>\n', []],
    ['two that read back', [arrow, sign('!=', '≠', 'not_equal')], '==>!=\n', []],
  ])('are all named where they read as another one: %s', (_, nodes, source, reports) => {
    expect(written(paragraph(...nodes))).toEqual([source, reports])
  })

  it('names only the fields of a sign that grows', () => {
    const fields = ['kind', 'source', 'glyph'].map((name) => `${FIELD}0/children/0/${name}`)
    expect(written(paragraph(sign('<=', '≤', 'less_than_or_equal'), arrow))).toEqual(['<===>\n', [...fields, `${NODE}0/children/1`]])
  })
})

it('names a symbol without a valid name beside another loss (C2-I-093)', () => {
  expect(written(quote(paragraph(text('a\n\nb'), { type: 'symbol', name: 'x y' }, { type: 'symbol', name: 'z' })))[1])
    .toEqual([`${FIELD}0/children/0/children/0/value`, `${NODE}0/children/0/children/1`])
})

describe('a table without a row behind a lost comment', () => {
  const comment = (): Block => ({ type: 'comment', form: 'braced', value: 'c' }) as Block
  const table = (columns: number, body: object): Block => ({ type: 'table',
    columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children: [{ type: 'table_body', ...body }] }) as Block

  it('names its columns and the fields of its body', () => {
    const body = { lang: 'fr', dir: 'rtl', children: [comment()] }
    expect(written(quote(comment(), quote(table(1, body))))).toEqual(['> {% c %}\n>\n> > {table body-rows=0}\n> > ```csv\n> > ```\n', [
      `${NODE}0/children/0`, `${FIELD}0/children/1/children/0/columns`,
      ...['lang', 'dir'].map((name) => `${FIELD}0/children/1/children/0/children/0/${name}`),
      `${NODE}0/children/1/children/0/children/0/children/0`,
    ]])
  })

  it('names no columns where it has none', () => {
    expect(written(quote(comment(), table(0, { children: [] })))[1]).toEqual([`${NODE}0/children/0`])
  })
})

describe('a line comment in a cell', () => {
  const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
  const link = (href: string, ...children: Inline[]): Inline => ({ type: 'link', href, children })
  const table = (...cells: Inline[][]): Block => ({ type: 'table', columns: cells.map(() => ({ type: 'table_column' })),
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: cells.map((children) => ({
      type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })) }] }] }) as Block
  const list = (...children: Block[]): Block =>
    ({ type: 'definition_list', children: [{ type: 'definition_description', children }] }) as Block

  it('takes in each text behind it, and all of them are named', () => {
    const cell = [text('%% z'), mark('emphasis', comment('c'), soft), text('^[n]'), text('q')]
    const [source, reports] = written(list(table(cell)))
    expect(source).toBe(': | \\%% z{/ %% c /}^[n]q |\n')
    const place = `${FIELD}0/children/0/children/0/children/0/children/0/children/0/children/0/children`
    expect(reports).toContain(`${place}/2/value`)
    expect(reports).toContain(`${place}/3/value`)
  })

  it('takes in no text behind a hard break', () => {
    expect(written(table([comment('c'), { type: 'hard_break' }, text('q')]))[1].filter((report) => report.endsWith('/2/value')))
      .toEqual([])
  })

  it('is named where it takes in the next cell', () => {
    const [source, reports] = written(table([link('a`b', link('a`b'), text('`w`')), comment(' k')], [link('u', soft, text('z`'))]))
    expect(source).toBe('| [[](a`b)\\`w\\`](a`b) %%  k | [ z`](u) |\n')
    expect(reports).toContain(`${FIELD}0/children/0/children/0/children/0/children/0/children/1/value`)
  })

  it('has no report where its value stands', () => {
    expect(written(table([comment('k')]), paragraph(text('a\n\nb')))[1]).toEqual([`${FIELD}1/children/0/value`])
  })
})

it('names a code span behind a raw inline that a blank line splits', () => {
  expect(written(paragraph(raw, { type: 'code', value: 'c' }))).toEqual(['`a\n\nb`{=html}`c`\n',
    [`${NODE}0/children/0`, `${NODE}0/children/1`]])
  expect(written(paragraph({ type: 'code', value: 'c' }, text('x'), raw))[1]).toEqual([`${NODE}0/children/2`])
})

describe('behind a note that a blank line splits, in a block whose report goes', () => {
  const note: Inline = { type: 'inline_footnote', children: [raw] }
  const math: Inline = { type: 'math', display: false, value: 'x|y' }
  const paths = (...children: Inline[]): string[] =>
    written({ type: 'div', children: [{ ...paragraph({ type: 'hard_break' }, ...children), attrs: { classes: ['c'] } }] } as Block)[1]

  it('names math that reads back as text', () => {
    expect(paths(note, math)).toEqual([`${NODE}0/children/0/children/1/children/0`, `${NODE}0/children/0/children/2`])
  })

  it('names a break and a text that a code span takes in', () => {
    expect(paths(note, soft, text('q'), math)).toEqual([`${NODE}0/children/0/children/1/children/0`,
      `${NODE}0/children/0/children/2`, `${FIELD}0/children/0/children/3/value`, `${NODE}0/children/0/children/4`])
  })

  it('names an image beside a like one in the line in front', () => {
    const image = (alt: string): Inline => ({ type: 'image', src: 'u', alt })
    const line = (...children: Inline[]): object => ({ type: 'line', children })
    expect(written({ type: 'line_block', children: [line(image('[x')), line(text('a\n\nb'), image('a\n\nb'))] } as Block)[1])
      .toEqual([`${FIELD}0/children/1/children/0/value`, `${NODE}0/children/1/children/1`])
  })
})

it('names a sign that the mark of a split image joins', () => {
  const image: Inline = { type: 'image', src: 'a\n\nb', alt: 'i' }
  const signs = [sign('+-', '±', 'plus_minus'), sign('>=', '≥', 'greater_than_or_equal')]
  expect(written(paragraph(...signs, image))).toEqual(['+->=![i](a\n\nb)\n', [`${NODE}0/children/1`, `${NODE}0/children/2`]])
})

it('names a note that closes early behind a split text', () => {
  const note: Inline = { type: 'inline_footnote', children: [text('[k][]')] }
  const line = { type: 'line', children: [text('a\n'), note] }
  expect(written({ type: 'line_block', children: [line] } as Block)[1]).toContain(`${NODE}0/children/0/children/1`)
})

it('names a symbol behind a split text although an equal one stands in front of it', () => {
  const symbol = (): Inline => ({ type: 'symbol', name: 's' })
  expect(written(paragraph(symbol(), text('a\n\nb'), symbol()))).toEqual([':s:a\n\nb:s:\n', [`${FIELD}0/children/1/value`, `${NODE}0/children/2`]])
})

it('names no text behind a table whose last cell ends in a line comment', () => {
  const comment = { type: 'comment', form: 'line', value: ' c' }
  const cell = { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [comment, text('abc')] }] }
  const body = { type: 'table_body', children: [{ type: 'table_row', children: [cell] }] }
  const table = { type: 'table', columns: [{ type: 'table_column' }], children: [body] } as unknown as Block
  const [, reports] = written(table, paragraph(text('kept')), paragraph(text('x\n\ny')))
  expect(reports.filter((report) => report.includes(' /children/1/'))).toEqual([])
  expect(reports.some((report) => report.includes(' /children/0/'))).toBe(true)
})
