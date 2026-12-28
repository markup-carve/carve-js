// C2-L-035, C2-B-184, C2-W-067: a hard break of a pipe table cell is spelled with a continuation row.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline, Node, TableCellNode } from '../src/ast.ts'
import { format, parse, parseWithLayout, render, treesEqual, write, writeWithDiagnostics } from '../src/index.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const PARAGRAPH = '/children/0/children/0/children/0/children/0/children/0'
const text = (value: string): Inline => ({ type: 'text', value })
const hard: Inline = { type: 'hard_break' }
const soft: Inline = { type: 'soft_break' }
const code = (value: string): Inline => ({ type: 'code', value })
const [a, b, c] = [text('a'), text('b'), text('c')]
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const emphasis = (...children: Inline[]): Inline => ({ type: 'emphasis', children })

const cell = (children: Inline[]): TableCellNode => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })

function table(...cells: Inline[][]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: cells.map(() => ({ type: 'table_column' })),
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: cells.map(cell) }] }] }] }
}

const sameTree = (source: string, document: DocumentNode): boolean => treesEqual(parse(source).children[0]!, document.children[0] as Node)

describe('a hard break that is a child of the cell', () => {
  it.each<[string, Inline[][]]>([
    ['| a\\ | a\\ |\n+ b\\ | b |\n+ c | |\n', [[a, hard, b, hard, c], [a, hard, b]]],
    ['| a | a\\ |\n+ | b |\n', [[a], [a, hard, b]]],
    ['| a\\ | c |\n+ \\ | |\n+ b | |\n', [[a, hard, hard, b], [c]]],
    ['| \\ |\n+ a |\n', [[hard, a]]],
    ['| a\\  |\n', [[a, hard]]],
    ['| a\\ |\n+ \\  |\n', [[a, hard, hard]]],
    ['| \\  |\n', [[hard]]],
    ['| \\ |\n+ \\  |\n', [[hard, hard]]],
    ['| a\\ |\n+ b\\  |\n', [[a, hard, b, hard]]],
    ['| `x`\\ |\n+ `y` |\n', [[code('x'), hard, code('y')]]],
    ['| `x\\` b\\ |\n+ c |\n', [[code('x\\'), text(' b'), hard, c]]],
    ['| a\\\\\\ |\n+ \\b |\n', [[text('a\\'), hard, text('\\b')]]],
    ['| *a\\ |\n+ b* |\n', [[text('*a'), hard, text('b*')]]],
    ['| `a\\ |\n+ b` |\n', [[text('`a'), hard, text('b`')]]],
    ['| a\\|\\ |\n+ \\|b |\n', [[text('a|'), hard, text('|b')]]],
    ['| ^\\ |\n+ < |\n', [[text('^'), hard, text('<')]]],
    ['| a\\ |\n+ + b |\n', [[a, hard, text('+ b')]]],
    ['| *a*\\ |\n+ *b* |\n', [[strong(a), hard, strong(b)]]],
  ])('writes %j', (source, cells) => {
    const document = table(...cells)
    expect(writeWithDiagnostics(document)).toMatchObject({ source, diagnostics: [] })
    expect(sameTree(source, document)).toBe(true)
    expect(format(source)).toBe(source)
  })

  it.each([
    '|= a\\ |\n+ b |\n',
    '|={>} a\\ | c\\ |\n+ b | d |\n',
    '| a\\ | < | c |\n+ b | | |\n| x | y | z |\n',
    '| a\\ | c |\n+ b | |\n| ^ | d |\n',
    '> | a\\ |\n> + b |\n',
    '- x\n\n  | a\\ | c |\n  + b | |\n',
    '^[x]\n\n| a\\ |\n+ b |\n^ caption\n',
  ])('writes the parsed tree of %j the same with and without its record', (source) => {
    expect(write(parse(source))).toBe(source)
    expect(format(source)).toBe(source)
  })

  it('moves the fragment of a covered row behind the break into the row of its cell', () => {
    const document = parse('| a\\ | b |\n+ x\\ | |\n| ^ | d |\n+ e | |\n')
    expect(write(document)).toBe('| a\\ | b |\n+ x\\ | |\n+ e | |\n| ^ | d |\n')
    expect(sameTree(write(document), document)).toBe(true)
  })

  it('joins the fragments that no hard break ends', () => {
    expect(write(parse('| a\\ |\n+ b |\n+ c |\n'))).toBe('| a\\ |\n+ b c |\n')
  })
})

it.each([
  '::: \\\n| a\\ |\n+ b |\n:::\n',
  '> | a\\ |\n> + b |\n',
  '- | a\\ | x |\n  + b | |\n',
])('keeps the break of a cell in a container: %j', (source) => {
  expect(format(source)).toBe(source)
  expect(write(parse(source))).toBe(source)
})

describe('the record of a fragment behind a hard break', () => {
  it.each([
    ['| a\\ |\n+ b |\n', [[1, 2, 0]]],
    ['| a\\ |\n+ *b* |\n', [[1, 2, 0]]],
    ['| a\\ |\n+ \\ |\n+ b |\n', [[1, 2, 0], [2, 3, 0]]],
    ['| a\\ |\n+ b |\n+ c |\n', [[1, 2, 0], [2, 2, 2]]],
    ['| a\\ |\n+ HT b |\n\n*[HT]: x\n', [[1, 2, 0]]],
    ['| HT |\n+ b |\n\n*[HT]: x\n', [[1, 1, 1]]],
  ])('C2-L-020: %j', (source, expected) => {
    const wraps = parseWithLayout(source).layout.nodes.find((entry) => entry.wraps !== undefined)?.wraps
    expect(wraps).toEqual(expected.map(([line, child, offset]) => ({ line, path: `${PARAGRAPH}/children/${child}`, offset })))
    expect(format(source)).toBe(source)
  })
})

describe('a hard break inside a form of the cell', () => {
  it.each<[string, string[], Inline[]]>([
    ['| *a*\\ |\n+ *b* c |\n', ['0'], [strong(a, hard, b), text(' c')]],
    ['| *x /a/*\\ |\n+ */b/ y* |\n', ['0', '0/1'], [strong(text('x '), emphasis(a, hard, b), text(' y'))]],
    ['| *a*\\ |\n+ *b*\\ |\n+ *c* |\n', ['0'], [strong(a, hard, b, hard, c)]],
    ['| *a*\\  |\n', ['0'], [strong(a, hard)]],
    ['| \\ |\n+ *b* |\n', ['0'], [strong(hard, b)]],
    ['| [a](u)\\ |\n+ [b](u) |\n', ['0'], [{ type: 'link', href: 'u', children: [a, hard, b] }]],
    ['| [a]{#i .c}\\ |\n+ [b]{.c} |\n', ['0'], [{ type: 'span', attrs: { id: 'i', classes: ['c'] }, children: [a, hard, b] }]],
    ['| [a]{#i}\\ |\n+ [b]{} |\n', ['0'], [{ type: 'span', attrs: { id: 'i' }, children: [a, hard, b] }]],
    ['| a\\ |\n+ b |\n', ['0'], [{ type: 'small_caps', children: [a, hard, b] }]],
    ['| ^[a\\ b]\\ |\n+ c |\n', ['0/1'], [{ type: 'inline_footnote', children: [a, hard, b] }, hard, c]],
    ['| :kbd[a\\ b] |\n', ['0/1'], [{ type: 'inline_extension', name: 'kbd', children: [a, hard, b] }]],
    ['| ^[*a\\ b*] |\n', ['0/0/1'], [{ type: 'inline_footnote', children: [strong(a, hard, b)] }]],
    ['| *a b*\\ |\n+ c |\n', ['0/1'], [strong(a, soft, b), hard, c]],
    ['| a\\ |\n+ b |\n', ['2/value'], [a, hard, text(' b')]],
  ])('writes %j and reports %j', (source, losses, content) => {
    const document = table(content)
    const before = JSON.stringify(document)
    const written = writeWithDiagnostics(document)
    expect(written.source).toBe(source)
    expect(written.diagnostics.map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, '').replaceAll('/children/', '/'))).toEqual(losses)
    expect(format(source)).toBe(source)
    expect(JSON.stringify(document)).toBe(before)
  })
})

describe('a line comment in the row of a break', () => {
  const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
  it.each<[string, string[], Inline[]]>([
    ['| %% x\\ |\n+ b |\n', ['0/value', '1'], [comment('x'), hard, b]],
    ['| a\\ |\n+ %% x\\ |\n+ b |\n', ['2/value', '3'], [a, hard, comment('x'), hard, b]],
    ['| %% x a\\ |\n+ b |\n', ['0/value', '1', '2/value', '3'], [comment('x'), soft, a, hard, b]],
    ['| %% x\\ b |\n', ['0/value', '1', '2/value'], [comment('x\\'), soft, b]],
    ['| %% x\\\\ a b |\n', ['0/value', '1', '2/value', '3', '4/value'], [comment('x\\'), hard, a, soft, b]],
  ])('writes %j and reports %j', (source, losses, content) => {
    const written = writeWithDiagnostics(JSON.parse(JSON.stringify(table(content))) as DocumentNode)
    expect(written.source).toBe(source)
    expect(written.diagnostics.map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, ''))).toEqual(losses)
  })
})

describe('the row that ends a line comment in a cell', () => {
  const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
  const ruby = (...base: Inline[]): Inline => ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base, annotation: [text('r')] }] })
  const paths = (content: Inline[], wraps?: [line: number, child: number, offset: number][]): string[] => {
    const row = '/children/0/children/0/children/0'
    const layout = wraps && { version: 1 as const, nodes: [{ path: row, continuationLines: wraps.length },
      { path: `${row}/children/0`, wraps: wraps.map(([line, child, offset]) => ({ line, path: `${PARAGRAPH}/children/${child}`, offset })) }] }
    const document = JSON.parse(JSON.stringify(table(content))) as DocumentNode
    return writeWithDiagnostics(document, layout ? { layout } : {}).diagnostics
      .map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, '') ?? '')
  }

  it('reports the text in front of a recorded offset', () => {
    const pipes = '|'.repeat(605)
    expect(paths([comment('x'), soft, text(`${pipes} b`)], [[1, 2, 606]])).toEqual(['0/value', '1', '2/value'])
    expect(paths([comment('x'), soft, text(' b')], [[1, 2, 1]])).toEqual(['1'])
    expect(paths([comment('x'), soft, text('a b'), hard, c], [[1, 2, 2], [2, 4, 0]])).toEqual(['0/value', '1', '2/value'])
  })

  it.each<[string, Inline[], string[]]>([
    ['in a ruby base', [comment('x\\'), hard, ruby(a, hard, b), hard, c],
      ['0/value', '1', '2', '2/pairs/0/base/0/value', '2/pairs/0/base/1']],
    ['in a nested ruby base', [comment('x\\'), hard, ruby(ruby(a, hard, b)), hard, c],
      ['0/value', '1', '2', '2/pairs/0/base/0', '2/pairs/0/base/0/pairs/0/base/0/value', '2/pairs/0/base/0/pairs/0/base/1']],
  ])('ends the comment at a hard break %s', (_, content, losses) => {
    expect(paths(content)).toEqual(losses)
  })

  it('ends the comment at a recorded row that starts at a form written without a mark', () => {
    const small: Inline = { type: 'small_caps', children: [b] }
    expect(paths([comment('x'), text('a '), small, hard, c], [[1, 2, 0], [2, 4, 0]])).not.toContain('3')
  })

  it.each([['`', 'hi`'], ['{%', 'hi%}']])('reports no break behind %j, which takes the comment of a small caps', (raw, value) => {
    const cited: Inline = { type: 'citation_group', raw, children: [] }
    expect(paths([cited, { type: 'small_caps', children: [comment(value)] }, hard, a])).not.toContain('2')
  })

  it('keeps the comment open behind a hard break in an annotation, which ends no row', () => {
    const annotated: Inline = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [a], annotation: [b, hard, c] }] }
    expect(paths([comment('x\\'), hard, annotated, hard, c])).toContain('3')
  })
})

it('writes an edit in a recorded row behind a line comment', () => {
  const { tree, layout } = parseWithLayout('| %% x |\n+ a\\ |\n+ b |\n')
  const edited = JSON.parse(JSON.stringify(tree).replace('"value":"b"', '"value":"c"')) as DocumentNode
  expect(write(edited, { layout })).toBe('| %% x |\n+ a\\ |\n+ c |\n')
})

it('splits a mark in a frozen cell paragraph', () => {
  const document = table([strong(a, hard, b)])
  const [grid] = document.children
  const group = grid?.type === 'table' ? grid.children[0] : undefined
  const row = group?.type === 'table_body' ? group.children[0] : undefined
  if (row?.type !== 'table_row') throw new Error('no row')
  for (const { children } of row.children) for (const block of children) Object.freeze(block)
  expect(writeWithDiagnostics(document).source).toBe('| *a*\\ |\n+ *b* |\n')
})

it('C2-B-184: every mix of up to four nodes reads back', () => {
  const parts: Inline[] = [a, hard, code('x'), strong(b), text('*'), text('_ ')]
  const failures: string[] = []
  let count = 0
  const extend = (content: Inline[]): void => {
    const separate = content.every((node, at) => node.type !== 'text' || content[at + 1]?.type !== 'text')
    const codes = content.some((node, at) => node.type === 'code' && content[at + 1]?.type === 'code')
    if (content.includes(hard) && separate && !codes) {
      count++
      // Each place holds a node of its own, since the writer keeps its choices per node.
      const document = JSON.parse(JSON.stringify(table(content, [c]))) as DocumentNode
      const { source, diagnostics } = writeWithDiagnostics(document)
      const last = content.at(-1)
      const blankEnd = last?.type === 'text' && last.value.endsWith(' ')
      if (diagnostics.length > 0 || format(source) !== source || (!blankEnd && !sameTree(source, document))) failures.push(source)
    }
    if (content.length < 4) for (const part of parts) extend([...content, part])
  }
  extend([])
  expect(count).toBeGreaterThan(300)
  expect(failures).toEqual([])
})

it.each([
  ['in the cell', (content: Inline[]): Inline[] => content],
  ['inside a strong', (content: Inline[]): Inline[] => [strong(...content)]],
])('C2-L-035: a cell takes time in step with its hard breaks, %s', (_, wrap) => {
  const document = (breaks: number): DocumentNode =>
    JSON.parse(JSON.stringify(table(wrap(Array.from({ length: breaks }, () => [a, hard]).flat().concat(b))))) as DocumentNode
  const [small, large] = [document(500), document(4000)]
  const run = (tree: DocumentNode) => (): string => format(writeWithDiagnostics(tree).source)
  expect(linearityExcess(run(small), run(large), 8)).toBeLessThan(LINEARITY_LIMIT)
})

describe('carve#8751', () => {
  const definitions = '\n\n[a b]: /ab\n[a]: /a\n[b]: /b\n'

  it('writes the parts of a split reference link in the full form, with the label of the whole link', () => {
    const link: Inline = { type: 'link', key: 'a b', namespace: 'link', refForm: 'collapsed', children: [a, hard, b] }
    const document = parse(`| x |${definitions}`)
    const [grid] = table([link]).children
    const written = writeWithDiagnostics({ ...document, children: [grid!, ...document.children.slice(1)] })
    expect(written.source).toMatch(/^\| \[a\]\[a b\]\\ \|\n\+ \[b\]\[a b\] \|\n/u)
    expect(written.diagnostics.map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, ''))).toEqual(['0'])
    expect(render(written.source).match(/href="[^"]*"/gu)).toEqual(['href="/ab"', 'href="/ab"'])
  })

  it('keeps the label of a parsed collapsed reference', () => {
    const [paragraph, ...rest] = parse(`[a\\\nb][]${definitions}`).children
    if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
    const [grid] = table(paragraph.children).children
    expect(writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [grid!, ...rest] }).source).toMatch(/^\| \[a\]\[a\\ b\]\\ \|\n\+ \[b\]\[a\\ b\] \|\n/u)
  })

  it('keeps the form of a split reference whose key has no full form in a cell', () => {
    const [paragraph, ...rest] = parse('[a\\|b\\\nc][]\n\n[a|b c]: /x\n').children
    if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
    const [grid] = table(paragraph.children).children
    const { source } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [grid!, ...rest] })
    expect(source).toMatch(/^\| \[a\\\|b\]\[\]\\ \|\n\+ \[c\]\[\] \|\n/u)
    const [read] = parse(source).children
    expect(read?.type === 'table' && read.columns.length).toBe(1)
  })

  const ruby = (base: Inline[], annotation: Inline[] = [c]): Inline => ({ type: 'ruby', pairs: [{ type: 'ruby_pair', base, annotation }] })
  it.each<[string, Inline[], string, string[]]>([
    ['in a ruby base', [ruby([strong(a, hard, b)])], '| *a*\\ |\n+ *b*(c) |\n', ['0', '0/pairs/0/base/0']],
    ['in a ruby base behind a word', [text('p'), ruby([strong(a, hard, b)])], '| p{*a*}\\ |\n+ *b*(c) |\n', ['1', '1/pairs/0/base/0']],
    ['between text in a ruby base', [text('x '), ruby([text('p'), strong(a, hard, b), text('q')]), text(' y')],
      '| x p{*a*}\\ |\n+ {*b*}q(c) y |\n', ['1', '1/pairs/0/base/1']],
    ['in a nested ruby base', [ruby([ruby([emphasis(a, hard, b)])])], '| /a/\\ |\n+ /b/(c)(c) |\n',
      ['0', '0/pairs/0/base/0', '0/pairs/0/base/0/pairs/0/base/0']],
    ['around a ruby, which stays whole', [strong(ruby([a, hard, b]))], '| *a\\ b(c)* |\n', ['0/children/0', '0/children/0/pairs/0/base/1']],
    ['in a ruby annotation', [ruby([a], [strong(b, hard, c)])], '| a(*b\\ c*) |\n', ['0', '0/pairs/0/annotation/0/children/1']],
  ])('splits a mark %s as the ruling of the ticket says', (_, content, source, losses) => {
    const document = table(content)
    const before = JSON.stringify(document)
    const written = writeWithDiagnostics(document)
    expect(written.source).toBe(source)
    expect(written.diagnostics.map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, ''))).toEqual(losses)
    expect(JSON.stringify(document)).toBe(before)
  })

  it('keeps the recorded rows of a line comment when an edit only adds hard breaks', () => {
    const { tree, layout } = parseWithLayout('| %% x |\n+ a |\n')
    const edited = JSON.parse(JSON.stringify(tree)) as DocumentNode
    const [grid] = edited.children
    const block = grid?.type === 'table' && grid.children[0]?.type === 'table_body' ? grid.children[0].children[0] : undefined
    const paragraph = block?.type === 'table_row' ? block.children[0]?.children[0] : undefined
    if (paragraph?.type !== 'cell_paragraph') throw new Error('no cell paragraph')
    paragraph.children.push(hard, b)
    expect(writeWithDiagnostics(edited, { layout })).toMatchObject({ source: '| %% x |\n+ a\\ |\n+ b |\n', diagnostics: [] })
  })

  const x = '| %% x |\n+ a\\ |\n+ b'
  it.each<[string, string, Inline[], string, string[]]>([
    ['one break (carve#8759)', `${x} |\n`, [hard, c], `${x}\\ |\n+ c |\n`, []],
    ['two breaks', `${x} |\n`, [hard, c, hard, b], `${x}\\ |\n+ c\\ |\n+ b |\n`, []],
    ['a break behind a recorded row without one', `${x} |\n+ c |\n`, [hard, a], `${x} |\n+ c\\ |\n+ a |\n`, []],
    ['a break in small caps', `${x} |\n`, [{ type: 'small_caps', children: [hard, c] }], `${x}\\ |\n+ c |\n`, ['4']],
    ['a break behind a comment that ends in a backslash', '| %% x\\ |\n+ a |\n', [hard, b], '| %% x\\ |\n+ a\\ |\n+ b |\n', []],
    ['a break that pairs with the backslash of a comment', `${x} %% y\\ |\n`, [hard, c], `${x} %% y\\\\ |\n+ c |\n`, ['4/value', '5', '6/value']],
  ])('keeps the recorded rows of a cell that holds a break before the edit adds %s', (_, source, added, written, losses) => {
    const { tree, layout } = parseWithLayout(source)
    const edited = JSON.parse(JSON.stringify(tree)) as DocumentNode
    const [grid] = edited.children
    const block = grid?.type === 'table' && grid.children[0]?.type === 'table_body' ? grid.children[0].children[0] : undefined
    const paragraph = block?.type === 'table_row' ? block.children[0]?.children[0] : undefined
    if (paragraph?.type !== 'cell_paragraph') throw new Error('no cell paragraph')
    paragraph.children.push(...added)
    const output = writeWithDiagnostics(edited, { layout })
    expect(output.source).toBe(written)
    expect(output.diagnostics.map(({ path }) => path?.replace(`${PARAGRAPH}/children/`, ''))).toEqual(losses)
  })

  it('keeps no row of a comment cell whose record contradicts its row', () => {
    const { tree, layout } = parseWithLayout('| a |\n+ b %% x |\n')
    const nodes = layout.nodes.map((entry) => entry.continuationLines === undefined ? entry : { ...entry, continuationLines: 0 })
    expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } }).source).toBe('| a b %% x |\n')
  })
})

it('writes a space for each of two soft breaks in a row (C2-W-067)', () => {
  const { source, diagnostics } = writeWithDiagnostics(table([a, soft, soft, b]))
  expect(source).toBe('| a  b |\n')
  expect(diagnostics.map(({ path }) => path)).toEqual([`${PARAGRAPH}/children/1`, `${PARAGRAPH}/children/2`])
})
