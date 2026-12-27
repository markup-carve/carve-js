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
  const columns = Array.from({ length: 2 }, () => ({ type: 'table_column' }))
  return { type: 'table', columns, children: [...lead, { type: 'table_body', children: rows }] }
}

const tree = (...children: Json[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children }) as unknown as DocumentNode

const SHAPES = {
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

describe('rows that differ only in words', () => {
  it('keep their own words and escapes', () => {
    const { source } = writeWithDiagnostics(tree(table(rows('lossy', 30), comment)))
    expect(cellTexts(source)).toEqual(Array.from({ length: 30 }, (_, at) => [`a${at} b`, '`c` ^[n]']).flat())
  })

  it('are read again where a word has a definition', () => {
    const lines = ['foo', 'bar', 'baz'].map((word) => row(cell(text(word), soft, text('b')), cell(text('`c`'))))
    const { source } = writeWithDiagnostics(tree(table(lines), { type: 'abbreviation_def', key: 'bar', expansion: 'B', namespace: 'abbr' }))
    expect(source).toContain('| foo b |')
    expect(source).toContain('| baz b |')
  })
})

describe('the cost of a table', () => {
  const written = new Map<string, DocumentNode>()
  const write = (key: string): void => { writeWithDiagnostics(written.get(key)!) }
  const built = (key: string, value: DocumentNode): string => {
    written.set(key, value)
    return key
  }

  perfIt.each([['plain', []], ['lossy', [comment]], ['joined', []]] as const)('grows with its rows: %s', (shape, lead) => {
    expectBuiltInputScansLinearly(write, (count) => built(' '.repeat(count), tree(table(rows(shape, count), ...lead))),
      { label: `${shape} table`, smallRepeats: 100, largeRepeats: 400, minSampleMs: 50 })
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
