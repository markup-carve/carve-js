// A comment at the head of a table and rows that differ only in words add no writes of their own, and change neither the
// source of the other rows nor their reports.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'
import { expectBuiltInputScansLinearly, lowestAccusedRatio, perfIt, timeCalls } from './helpers/scaling.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const soft: Json = { type: 'soft_break' }
const comment: Json = { type: 'comment', form: 'line', value: 'c' }
const cell = (...children: Json[]): Json => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })
const row = (...children: Json[]): Json => ({ type: 'table_row', children })

function table(rows: Json[], ...lead: Json[]): Json {
  const columns = (rows[0]?.children as Json[]).map(() => ({ type: 'table_column' }))
  return { type: 'table', columns, children: [...lead, { type: 'table_body', children: rows }] }
}

const tree = (...children: Json[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children }) as unknown as DocumentNode

const SHAPES = {
  // The one whose rows take over the lines of the first.
  apart: (at: number) => row(cell(text('`x`')), cell(text('`')), cell(text(` a${at}`))),
  plain: (at: number) => row(cell(text(`a${at}`)), cell(text(`b ${at}`))),
  lossy: (at: number) => row(cell(text(`a${at}`), soft, text('b')), cell(text('`c` ^[n]'))),
  joined: (at: number) => row(cell(text(`a${at} \``)), cell(text('b` c'))),
}
const rows = (shape: keyof typeof SHAPES, count: number): Json[] => Array.from({ length: count }, (_, at) => SHAPES[shape](at))

/** The text of each cell that `source` reads as. */
function cellTexts(source: string): string[] {
  const found: string[] = []
  const visit = (node: Json, inCell: boolean): void => {
    if (node.type === 'table_cell') found.push('')
    if (inCell && typeof node.value === 'string') found.push(`${found.pop()}${node.type === 'text' ? '' : `<${node.type}>`}${node.value}`)
    for (const child of (node.children ?? []) as Json[]) visit(child, inCell || node.type === 'table_cell')
  }
  visit(parse(source) as unknown as Json, false)
  return found
}

describe('a table that starts with a comment', () => {
  it.each(['plain', 'lossy', 'joined'] as const)('has the rows and the reports of the same table without it: %s', (shape) => {
    const bare = writeWithDiagnostics(tree(table(rows(shape, 12))))
    const { source, diagnostics } = writeWithDiagnostics(tree(table(rows(shape, 12), comment)))
    expect(source).toBe(`%% c\n${bare.source}`)
    const [own, ...others] = diagnostics.map(({ code, path }) => `${code} ${path}`)
    // Without another loss the report names the table.
    expect(own).toBe(`structure-unspellable /children/0${others.length > 0 ? '/children/0' : ''}`)
    expect(others).toEqual(bare.diagnostics.map(({ code, path }) => `${code} ${path?.replace('/children/0/children/0', '/children/0/children/1')}`))
  })

  it('is found in a quote and in a list item', () => {
    const held = table(rows('lossy', 3), comment)
    const { source } = writeWithDiagnostics(tree({ type: 'block_quote', children: [held] },
      { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [held] }] }))
    expect(source.match(/%% c/gu)).toHaveLength(2)
    expect(cellTexts(source).filter((value) => value.includes('<'))).toEqual([])
  })
})

describe('a commented table in an extension', () => {
  it('is not reported where the source of the extension is written', () => {
    const value = { type: 'document', astVersion: '3.0', extensions: [{ name: 'ex.box', version: '1', required: false, slots: [] }],
      children: [{ type: 'block_extension', name: 'ex.box', version: '1', children: [table(rows('plain', 1), comment)], fallback: [],
        source: { form: 'div', name: 'box', body: 'x\n' } }] } as unknown as DocumentNode
    expect(writeWithDiagnostics(value)).toMatchObject({ source: '::: box\nx\n:::\n', diagnostics: [] })
  })
})

describe('rows that differ only in words', () => {
  it('keep their own words and escapes', () => {
    const { source } = writeWithDiagnostics(tree(table(rows('lossy', 30), comment)))
    expect(cellTexts(source)).toEqual(Array.from({ length: 30 }, (_, at) => [`a${at} b`, '`c` ^[n]']).flat())
  })

  it('can hold more words than a call takes arguments', () => {
    const lines = ['a', 'b'].map((word) => row(cell(text('`x`')), cell(text('`')), cell(text(` ${word}`.repeat(130_000)))))
    const { source } = writeWithDiagnostics(tree(table(lines, comment)))
    expect(source.match(/ b/gu)).toHaveLength(130_000)
  })

  it('are read again where a word has a definition', () => {
    const lines = ['foo', 'bar', 'baz'].map((word) => row(cell(text(word), soft, text('b')), cell(text('`c`'))))
    const { source } = writeWithDiagnostics(tree(table(lines), { type: 'abbreviation_def', key: 'bar', expansion: 'B', namespace: 'abbr' }))
    expect(source).toContain('| foo b |')
    expect(source).toContain('| baz b |')
  })

  const code = [cell(text('`x`')), cell(text('`'))]
  const alone = (line: Json, columns: number): string => writeWithDiagnostics(tree(wide([line], columns))).source
  const wide = (lines: Json[], columns: number): Json =>
    ({ ...table(lines), columns: Array.from({ length: columns }, () => ({ type: 'table_column' })) })

  it('keep their own column spans', () => {
    const lines = [2, 3].map((span) => row(code[0]!, { ...code[1]!, colspan: span }, { ...cell(text(' a')), colspan: 5 - span }))
    const { source } = writeWithDiagnostics(tree(wide(lines, 6)))
    expect(source).toBe(lines.map((line) => alone(line, 6)).join(''))
  })

  it('keep a field name that is also a word of the first row', () => {
    const lines = [' class', ' foo'].map((last) => ({ ...row(...code, cell(text(last))), attrs: { classes: ['e.f'] } }))
    const { source } = writeWithDiagnostics(tree(wide(lines, 3)))
    expect(source.match(/class="e\.f"/gu)).toHaveLength(2)
    expect(source).toBe(lines.map((line) => alone(line, 3)).join(''))
  })

  it('keep an attribute that is also a word of metadata which no source shows', () => {
    const lines = ['foo', 'bar'].map((title) => ({ ...row(...code, cell(text(' a'))), attrs: { keyValues: [['value', 'foo']] },
      metadata: { title: [{ type: 'text', value: title }] } }))
    const { source } = writeWithDiagnostics(tree(wide(lines, 3)))
    expect(source.match(/value=foo/gu)).toHaveLength(2)
  })

  it.each([
    ['the description of an image', 'en', (word: string): Json[] => [{ type: 'image', src: '/', alt: '!', longDescription: [{ type: 'paragraph', children: [text(word)] }] }], ['en', 'fr']],
    ['the letter of an escape', 'n', (space: string): Json[] => [text(`${space} a`)], ['\n', '\t']]
  ])('keep a language that is also %s', (_, lang, content, values) => {
    const lines = values.map((value) => row(...code, { ...cell(...content(value)), lang }))
    const { source } = writeWithDiagnostics(tree(table(lines, comment)))
    expect(source.match(new RegExp(`:${lang}\\b`, 'gu'))).toHaveLength(2)
  })
})

describe('the cost of a table', () => {
  const written = new Map<string, DocumentNode>()
  const write = (key: string): void => { writeWithDiagnostics(written.get(key)!) }
  const built = (key: string, value: DocumentNode): string => {
    written.set(key, value)
    return key
  }

  perfIt.each([['plain', []], ['lossy', [comment]], ['joined', []], ['apart', [comment]]] as const)('grows with its rows: %s', (shape, lead) => {
    expectBuiltInputScansLinearly(write, (count) => built(' '.repeat(count), tree(table(rows(shape, count), ...lead))),
      { label: `${shape} table`, smallRepeats: 100, largeRepeats: 400, minSampleMs: 50 })
  })

  perfIt('grows with its text where the first row holds a long word', () => {
    const line = (word: string): Json => row(cell(text('`x`')), cell(text('`')), cell(text(` ${word}`)))
    const short = (at: number): string => at.toString(2).replaceAll('0', 'x').replaceAll('1', 'y')
    expectBuiltInputScansLinearly(write, (count) => built(' '.repeat(count),
      tree(table([line('z'.repeat(count * 20)), ...Array.from({ length: count }, (_, at) => line(short(at)))], comment))),
      { label: 'table with a long word', smallRepeats: 100, largeRepeats: 400, minSampleMs: 50 })
  })

  // It was 2.5 times that of the table without the comment.
  perfIt('does not rise with a comment at its head', () => {
    const [bare, commented] = [tree(table(rows('lossy', 100))), tree(table(rows('lossy', 100), comment))]
    const cost = (value: DocumentNode): number => timeCalls(() => { writeWithDiagnostics(value) }, 200).msPerCall
    cost(bare)
    cost(commented)
    expect(lowestAccusedRatio(() => ({ ratio: cost(commented) / cost(bare) }), 1.6).measured.ratio).toBeLessThan(1.6)
  })
})
