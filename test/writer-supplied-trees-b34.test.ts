import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, parseWithLayout, render, writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children?: unknown[], more: Fields = {}): Fields =>
  ({ type, ...children === undefined ? {} : { children }, ...more })
const text = (value: string, more: Fields = {}): Fields => node('text', undefined, { value, ...more })
const cell = (...children: unknown[]): Fields => node('table_cell', [node('cell_paragraph', children)], { header: false })
const row = (...cells: Fields[]): Fields => node('table_row', cells)

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

describe('a table that keeps a valid header-rows in attrs', () => {
  const body = (...rows: Fields[]): Fields => node('table_body', rows)
  const table = (groups: Fields[], ...keyValues: [string, string][]): Fields =>
    node('table', groups, { columns: [node('table_column')], attrs: { keyValues } })
  const rows = [row(cell(text('a'))), row(cell(text('b')))]
  const lost = ['field /children/0/attrs/keyValues/0']

  it.each(['1', '2', '5'])('C2-W-136: writes the count of the head it has and reports the kept %s', (count) => {
    const [source, losses] = written(table([body(...rows)], ['header-rows', count]))
    expect([source, losses]).toEqual(['{header-rows=0}\n| a |\n| b |\n', lost])
    expect(render(source)).not.toContain('<thead>')
  })

  it('C2-W-136: keeps a head of data cells at its own count', () => {
    const head = node('table_head', rows.slice(0, 1))
    expect(written(table([head, body(...rows.slice(1))], ['header-rows', '2']))).toEqual(['{header-rows=1}\n| a |\n| b |\n', lost])
  })

  it('C2-B-227: keeps a value that is no count, and the other keys', () => {
    expect(written(table([body(...rows)], ['header-rows', 'x']))).toEqual(['{header-rows=x}\n| a |\n| b |\n', []])
    expect(written(table([body(...rows)], ['header-rows', '1'], ['k', 'v']))).toEqual(['{k=v header-rows=0}\n| a |\n| b |\n', lost])
  })

  it('C2-W-136: does the same on a delimited table', () => {
    const { tree: document, layout } = parseWithLayout('{table}\n```csv\na\nb\n```\n')
    Object.assign(document.children[0] as object, { attrs: { keyValues: [['header-rows', '2']] } })
    const { source, diagnostics } = writeWithDiagnostics(document, { layout })
    expect(source).toBe('{table header-rows=1}\n```csv\na\nb\n```\n')
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/attrs/keyValues/0'])
  })
})

describe('a lossy table with alignTables', () => {
  const table = (...cells: Fields[]): DocumentNode => ({ type: 'document', astVersion: '3.0', extensions: [], children: [
    node('table', [node('table_body', cells.map((entry) => row(entry)))], { columns: [node('table_column')] })] }) as unknown as DocumentNode
  const soft = node('soft_break')
  const symbol = node('symbol', undefined, { name: 'a b' })

  it('C2-W-118: pads the columns to the cells as the repair leaves them', () => {
    const { source } = writeWithDiagnostics(table(cell(soft), cell(soft, symbol), cell(text('q'))), { alignTables: true })
    expect(source).toBe('|        |\n|  :a b: |\n| q      |\n')
    expect(writeWithDiagnostics(parse(source), { alignTables: true }).source).toBe('|       |\n| :a b: |\n| q     |\n')
  })

  it('C2-W-118: leaves the table alone without the option', () => {
    expect(writeWithDiagnostics(table(cell(soft), cell(soft, symbol))).source).toBe('| |\n|  :a b: |\n')
  })
})

describe('a row with a backtick in the key of a reference', () => {
  const definition = '\n\n[a`]: u\n'

  it.each([
    ['| \\`\\` | <\\---- \\`\\` | [a`][] \\`` <-\\- |'],
    ['| q \\`\\` | [a`][] \\`` <-\\- |'],
    ['| \\`\\` | q \\`\\` | [a`][] \\`` \\*z* |'],
    ['| \\`\\` | \\*q* \\`\\` | [a`][] \\`` \\*z* |'],
  ])('C2-W-088: keeps the text behind it: %s', (line) => {
    const source = line + definition
    const { source: written, diagnostics } = writeWithDiagnostics(parse(source))
    expect(diagnostics).toEqual([])
    expect(render(written)).toBe(render(source))
  })

  it('C2-W-088: takes no more escapes where another repair reads back', () => {
    const source = '| \\`\\` | [a`][] `` \\*z* |' + definition
    expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
  })
})

describe('the reports of a row with a column span', () => {
  const mark = node('table_cell', [], { header: false, span: 'colspan' })
  const wide = (child: Fields, more: Fields = {}): Fields => ({ ...cell(child), ...more })
  const table = (...rows: Fields[]): Fields =>
    node('table', [node('table_body', rows)], { columns: (rows[0]?.children as unknown[]).map(() => node('table_column')) })
  const first = '/children/0/children/0/children/0/children'

  it.each([[{ colspan: 2 }], [{}]])('C2-W-117: names the tag that is cut short and not the mark behind it: %j', (count) => {
    expect(written(table(row(wide(node('tag', undefined, { name: 'a|b' }), count), mark, cell(text('w')))))).toEqual(
      ['| #a | < | w |\n', [`field ${first}/0/children/0/children/0/name`]])
  })

  it.each([[{ colspan: 2 }], [{}]])('C2-W-124: leaves out a cell that reads back behind two joined ones: %j', (count) => {
    const link = (): Fields => cell(node('link', [text('q')], { href: 'a`b' }))
    const below = row(...['1', '2', '3', '4', '5'].map((value) => cell(text(value))))
    expect(written(table(row(link(), link(), wide(text('w'), count), mark, cell(text('x'))), below))[1]).toEqual(
      [`structure ${first}/0/children/0`, `structure ${first}/1`, `structure ${first}/1/children/0/children/0`])
  })
})
