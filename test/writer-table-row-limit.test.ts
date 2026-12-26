// C2-L-035: a row whose generated continuation rows would hold more than 10,000 empty cells writes their breaks as
// spaces (carve#8807). C2-W-088: the texts behind a lost break or blank of a cell keep their escapes (carve#8805).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, format, parse, writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../public/formats.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const hard = (): Json => ({ type: 'hard_break' })
const soft = (): Json => ({ type: 'soft_break' })
const strong = (...children: Json[]): Json => ({ type: 'strong', children })

function table(...rows: Json[][][]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{
    type: 'table', columns: rows[0]!.map(() => ({ type: 'table_column' })),
    children: [{ type: 'table_body', children: rows.map((cells) => ({ type: 'table_row', children: cells.map((children) => ({
      type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }],
    })) })) }],
  }] } as unknown as DocumentNode
}

const empty = (count: number): Json[][] => Array.from({ length: count }, () => [])
const breaks = (count: number): Json[] => [text('a'), ...Array.from({ length: count }, () => [hard(), text('a')]).flat()]
const continuations = (source: string): number => source.split('\n').filter((line) => line.startsWith('+')).length
const codes = (tree: DocumentNode): [number, number] => {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [continuations(source), diagnostics.filter((entry) => entry.code === 'structure-unspellable').length]
}

describe('C2-L-035: the limit of a table row', () => {
  it.each([
    ['first', (count: number, columns: number) => [breaks(count), ...empty(columns)]],
    ['last', (count: number, columns: number) => [...empty(columns), breaks(count)]],
  ])('keeps 10,000 empty cells and joins the row above it, breaks in the %s column', (_, row) => {
    expect(codes(table(row(100, 100)))).toEqual([100, 0])
    expect(codes(table(row(100, 101)))).toEqual([0, 100])
  })

  it('writes a source that grows with the breaks, not with their product', () => {
    const size = (count: number): number => writeWithDiagnostics(table([breaks(count), ...empty(count)])).source.length
    expect(size(1000)).toBeLessThan(5000)
    expect(size(2000)).toBeLessThan(10_000)
  })

  it('counts the cells of the other columns that a break fills', () => {
    expect(codes(table([breaks(101), breaks(101), ...empty(99)]))).toEqual([101, 0])
    expect(codes(table([breaks(101), breaks(101), ...empty(100)]))).toEqual([0, 202])
  })

  it('counts the columns of a span', () => {
    const html = (columns: number): string => `<table><tr><td colspan="${columns}">a${'<br>a'.repeat(100)}</td></tr></table>`
    expect(continuations(importDocument(html(101), { from: 'html' }).source)).toBe(100)
    expect(continuations(importDocument(html(102), { from: 'html' }).source)).toBe(0)
  })

  it('counts a soft break as no content behind a hard break', () => {
    expect(codes(table([[...breaks(99), hard(), soft()], ...empty(101)]))).toEqual([99, 1])
  })

  it('counts the breaks of a ruby in a cell with blocks', () => {
    const ruby = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: breaks(200), annotation: [text('r')] }] }
    const tree = table([[text('x')], ...empty(200)]) as unknown as { children: { children: { children: { children: Json[] }[] }[] }[] }
    tree.children[0]!.children[0]!.children[0]!.children[0]!.children = [
      { type: 'paragraph', children: [ruby] }, { type: 'paragraph', children: [text('y')] }]
    const [rows, lost] = codes(tree as unknown as DocumentNode)
    expect(rows).toBe(0)
    expect(lost).toBeGreaterThanOrEqual(200)
  })

  it.each([
    ['small caps', (ruby: Json): Json => ({ type: 'small_caps', children: [ruby] }), 0],
    ['small caps in small caps', (ruby: Json): Json => ({ type: 'small_caps', children: [{ type: 'small_caps', children: [ruby] }] }), 0],
    ['a strong in small caps', (ruby: Json): Json => ({ type: 'small_caps', children: [strong(ruby)] }), 0],
  ])('counts the breaks of a ruby in %s', (_, wrap, rows) => {
    const ruby = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: breaks(101), annotation: [text('r')] }] }
    expect(codes(table([[wrap(ruby)], ...empty(200)]))[0]).toBe(rows)
  })

  it('counts the breaks of an extension that is written as its fallback', () => {
    const extension = { type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback: breaks(101) }
    const write = (columns: number): number => codes(Object.assign(table([[extension], ...empty(columns)]), {
      extensions: [{ name: 'a.b', version: '1', required: false, slots: [] }],
    }))[0]
    expect(write(99)).toBe(101)
    expect(write(100)).toBe(0)
  })

  it('leaves the other rows, a break at the end and an unsplit strong alone', () => {
    const { source } = writeWithDiagnostics(table(
      [[...breaks(100), strong(text('b'), hard(), text('c')), hard()], ...empty(101)], [[text('d'), hard(), text('e')], ...empty(101)]))
    const lines = source.split('\n')
    expect(lines[0]).toContain('{*b c*}\\ ')
    expect(lines[1]).toMatch(/^\| d\\ \|/u)
    expect(lines[2]).toMatch(/^\+ e \|/u)
  })

  it('keeps the continuation rows that a source holds', () => {
    const source = `| a\\ |${' |'.repeat(101)}\n${'+ a\\ |\n'.repeat(99)}+ a |\n`
    expect(continuations(format(source))).toBe(100)
  })

  it('does not change the tree it was given', () => {
    const tree = table([[text(' x'), soft(), ...breaks(100)], ...empty(101)])
    const before = JSON.stringify(tree)
    writeWithDiagnostics(tree)
    expect(JSON.stringify(tree)).toBe(before)
  })
})

/** The texts of a tree in one string, so that each token that is still text is found in it. */
function readTexts(source: string): string {
  const found: string[] = []
  JSON.stringify(parse(source, { positions: false }), (_, value: unknown) => {
    if (typeof value === 'object' && value !== null && (value as Json).type === 'text') found.push(String((value as Json).value))
    return value
  })
  return found.join('\0')
}

describe('C2-W-088: the texts behind a lost break or blank', () => {
  it('writes the imported cell of the report', () => {
    const { source, diagnostics } = importDocument(
      '<table><tr><td><b>Bob<br></b> <i>CEO</i> #tag *x* [z](u)</td></tr></table>', { from: 'html' })
    expect(source).toBe('| *Bob*\\ |\n+ /CEO/ \\#tag \\*x* \\[z](u) |\n')
    expect(diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable', 'field-unspellable'])
  })

  const tokens = ['*x*', '[z](u)', '#t', '~s~', '^[n]', '`c`', '{=h=}', '/e/', '<http://a.b/>']
  const hosts: Record<string, (children: Json[]) => DocumentNode> = {
    pipe: (children) => table([children, [text('y')]]),
    paragraph: (children) => ({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }) as unknown as DocumentNode,
  }
  const gaps: Record<string, () => Json[]> = {
    nothing: () => [], blank: () => [text(' ')], comment: () => [{ type: 'comment', form: 'braced', value: 'c' }],
    'blank and comment': () => [text('\t'), { type: 'comment', form: 'braced', value: 'c' }, text(' ')],
  }
  const wraps = ['emphasis', 'strong', 'strike', 'highlight', 'small_caps', 'link', 'inline_footnote']
  const shapes = Object.keys(hosts).flatMap((host) => Object.keys(gaps).map((gap) => [host, gap] as const))

  it.each(shapes)('keeps every text in a %s with %s behind the break', (host, gap) => {
    for (const type of wraps) {
      for (const count of [1, 5, 9]) {
        const children = [{ type, ...(type === 'link' ? { href: '/l' } : {}), children: [text('Bob'), hard()] }, ...gaps[gap]!()]
        for (let at = 0; at < count; at++) children.push({ type: 'emphasis', children: [text('E')] }, text(` ${tokens[at]} .`))
        const { source } = writeWithDiagnostics(hosts[host]!(children))
        const read = readTexts(source)
        expect(tokens.slice(0, count).filter((token) => !read.includes(token)), `${type} ${count}: ${source}`).toEqual([])
      }
    }
  })

  it('keeps the texts behind a soft break and behind a line comment of a cell', () => {
    const { source } = writeWithDiagnostics(table([[text('B'), soft(), strong(text('s')), text(' #a *b* c')]]))
    expect(source).toBe('| B *s* \\#a \\*b* c |\n')
    const commented = writeWithDiagnostics(table([[text('B'), { type: 'comment', form: 'line', value: 'c' }, hard(), text('#a *b* c')]]))
    expect(commented.source).toBe('| B %% c\\ |\n+ \\#a \\*b* c |\n')
    expect(commented.diagnostics.map((entry) => entry.code)).toEqual(['field-unspellable', 'structure-unspellable'])
  })

  it.each<[string, Json[], string]>([
    ['a text', [text('a'), hard(), text('[z](u)')], '| %% ca\\ |\n+ \\[z](u) |\n'],
    ['a split strong', [strong(text('a'), hard(), text('b')), text('[z](u)')], '| %% c{*a*}\\ |\n+ *b*\\[z](u) |\n'],
  ])('keeps the escapes of the row behind a line comment that takes %s', (_, children, source) => {
    expect(writeWithDiagnostics(table([[{ type: 'comment', form: 'line', value: 'c' }, ...children]])).source).toBe(source)
  })

  it.each<[string, Json[], string]>([
    ['the start of a cell', [soft(), text("'q'")], "|  \\'q\\' | y |\n"],
    ['the start of a cell and a blank', [soft(), text(' /e/ '), text('[z](u)')], '|   \\/e/ \\[z](u) | y |\n'],
    ['the start of a line behind a hard break', [text('a'), hard(), soft(), text("'q' *x*")], "| a\\ | y |\n+ \\'q\\' \\*x* | |\n"],
    ['the start of small caps', [{ type: 'small_caps', children: [soft(), text("'q' *x*")] }], "|  \\'q\\' \\*x* | y |\n"],
    ['the start of the first of two lines', [soft(), { type: 'non_breaking_space' }, text('a'), hard(), text('/e/')], '|  \\ a\\ | y |\n+ \\/e/ | |\n'],
  ])('keeps the escapes of the texts behind a soft break at %s', (_, children, source) => {
    expect(writeWithDiagnostics(table([children, [text('y')]])).source.replace(/ +\|/gu, ' |')).toBe(source)
  })

  it('escapes the texts behind a break that the limit turns into a space at the start of a cell', () => {
    const { source } = writeWithDiagnostics(table([[hard(), text(' /e/ '), text('[z](u)')], ...empty(10_001)]))
    expect(source).toMatch(/^\|   \\\/e\/ \\\[z\]\(u\) \|/u)
  })

  it.each(['^', '<'])('escapes a text %s behind a space that a break leaves', (mark) => {
    const { source, diagnostics } = writeWithDiagnostics(table([[text('x')], [text('x')]], [[text('x')], [soft(), text(mark)]]))
    expect(source).toBe(`| x | x |\n| x |  \\${mark} |\n`)
    expect(diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
  })

  it('reports only the blank and the soft break around a paragraph text that needs an escape', () => {
    const { source, diagnostics } = writeWithDiagnostics(hosts.paragraph!([text(' '), text('*x*'), hard(), soft()]))
    expect(source).toBe(' \\*x*\\\n')
    expect(diagnostics.map((entry) => entry.path)).toEqual(['/children/0/children/0/value', '/children/0/children/3'])
  })

  it.each([
    ['a soft break alone', [soft()], '|   | y |\n'],
    ['a soft break at the end', [text('a'), soft()], '| a  | y |\n'],
    ['a soft break in front of a text', [soft(), text('x')], '|  x | y |\n'],
  ])('reports %s once and keeps the pipe form', (_, children, source) => {
    const written = writeWithDiagnostics(table([children, [text('y')]]))
    expect(written.source).toBe(source)
    expect(written.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
  })

  it('writes a blank once where a tree holds one node twice', () => {
    const shared = { type: 'emphasis', children: [text('E')] }
    const { source, diagnostics } = writeWithDiagnostics(hosts.paragraph!([text('B'), hard(), text(' '), shared, text(' x '), shared]))
    expect(source).toBe('B\\\n /E/ x /E/\n')
    expect(diagnostics.map((entry) => entry.code)).toEqual(['field-unspellable'])
  })
})
