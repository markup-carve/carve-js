import { expect, it } from 'vitest'
import { type DocumentNode, format, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { writeGroup } from '../src/write-plan-group.ts'
import { WORK_FLOOR } from '../src/write-repair-state.ts'
import { createWriter } from '../src/write-state.ts'
import { growthRatio } from './support/growth.ts'

// C2-W-088, carve#8757: the plain fallback repairs every leaf block, title and caption that did not read back.
it.each([
  ['two items, each with its own repair', '- {*a \\</\\#x\\*}> b*}\n- {k=\\"{"}\n'],
  ['a table and its caption', '| {k=\\"{"} |\n^ {k=\\"{"}\n'],
  ['a quote and its caption', '> x\\<a:b\\>=}\n^ <\\----\n'],
  ['an image caption beside another item', '- ![x](i)\n  ^ {k=\\"{"}\n- <\\----\n'],
  ['two lines of a line block', '::: |\n\\{=x {*\\*}*}\n<\\----\n:::\n'],
])('writes %s without a loss, and a second fmt keeps it', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([
  ['a heading whose span goes on', '== [a\n   \\| x |\n   b]{.k}\n'],
  ['a heading with two such lines', '== [a\n   # h\n   \\| x |\n   1. r\n   \\| x |]{.k}\n'],
  ['a term', ':: [a\n   \\| x |\n   b]{.k}\n: d\n'],
  ['a paragraph', '[a\n\\| x |\nb]{.k}\n'],
])('keeps the authored source of %s', (_name, source) => {
  expect(format(source)).toBe(source)
})

// C2-W-117: a lost CR does not make the text of a leaf block, title or caption a failed one.
it.each([
  '> <\\----\n^ hello!\r', '> <\\----\r\n^ hello!\r', '- <\\----\n- hello!\r', '- <\\----\n- == hello!\r', '- <\\----\n- a\n\n  hello!\r',
])('keeps a text that lost only its CR in %j', (source) => {
  const tree = parse(source)
  expect(JSON.stringify(tree)).toContain('hello!\\r')
  const written = writeWithDiagnostics(tree).source
  expect(written).toContain('hello!')
  // The CR is part of the line ending now (C2-B-010).
  expect(format(written)).toBe(written.replaceAll('\r\n', '\n'))
})

// C2-W-166: only what does not read back is escaped, so a second format finds nothing to take back.
it.each([
  ['a quote whose other paragraph splits', '> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}', '> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['two equal paragraphs before one that splits', '> hi!\n>\n> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}\n', '> hi!\n>\n> hi!\n>\n> x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['two paragraphs that split', '> *a\n> - c\n> d* x\\<a:b\\>=}\n>\n> [a\n> \\| x |\n> b]{.k}\n', '> *a\n> - c\n> d* x\\<a:b\\>=}\n>\n> [a\n> \\| x \\|\n> b]{.k}\n'],
  ['a reference beside another paragraph that fails', '> [<\\----][a] hi!\n>\n> <\\----\n', '> [\\<\\----][a] hi!\n>\n> \\<\\----\n'],
  ['a reference that fails alone', '[<\\----][a] hi!', '[\\<\\----][a] hi!\n'],
  ['a reference with its definition', 'q? [<\\----][a] hi!\n\n[a]: /u\n', 'q? [\\<\\----][a] hi!\n\n[a]: /u\n'],
])('keeps the text beside %s', (_name, source, expected) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe(expected)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([
  ['a piece of a split block equals a later one', '> x\\<a:b\\>=}\n>\n> [a\n> \\| `x |\n> x\\<a:b\\>=}`]{.k}\n>\n> | z |\n>\n> x\\<a:b\\>=}`]{.k}\n'],
  ['the same quote has a caption', '> x\\<a:b\\>=}\n>\n> [a\n> \\| `x |\n> x\\<a:b\\>=}`]{.k}\n>\n> | z |\n>\n> x\\<a:b\\>=}`]{.k}\n^ cap!\n'],
  ['an equal paragraph follows the one that fails', '> {k=\\"{"}\n>\n> <\\----\n>\n> \\%%%\n>\n> <\\----\n>\n> [a\n> \\| x |\n> b]{.k}\n'],
])('loses nothing where %s', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([[0], [1]])('keeps a paragraph beside one that takes several forms as it splits, %i before it', (before) => {
  const lines = ['intro', '```', '%%%', '***'].flatMap((value) => [{ type: 'soft_break' }, { type: 'text', value }]).slice(1)
  const other = { type: 'paragraph', children: [{ type: 'text', value: 'hi!' }] }
  const children = [...Array<object>(before).fill(other), { type: 'paragraph', children: lines }, other, other]
  const tree = { type: 'document', astVersion: '3.0', srcByteLength: 0, children: [{ type: 'block_quote', children }] } as unknown as DocumentNode
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(written.source.split('hi!')).toHaveLength(before + 3)
  expect(format(written.source)).toBe(written.source)
})

it('reads a definition-like item as the text it is in a list', () => {
  const source = '- [a]: /u!\n- <\\----\n'
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(written.source).toContain('[a]: /u!')
  expect(format(written.source)).toBe(written.source)
})

function writeSpent(source: string, spent: number, tree = parse(source), layout = true): { codes: string[], written: string } {
  const w = createWriter(layout ? new Map() : null, false)
  w.work.spent = spent
  const stats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
  writeGroup(w, { path: 'plan', check: true, stats }, tree, 0, true)
  return { codes: w.losses.entries.map((entry) => entry.code), written: w.lines.join('\n') }
}

it('keeps the group where the budget ends at a block read alone', () => {
  const source = '- [a]: /u!\n- <\\----\n'
  const results = Array.from({ length: 160 }, (_, left) => writeSpent(source, WORK_FLOOR - left))
  expect(results.some(({ codes }) => codes.includes('writer-refused'))).toBe(true)
  expect(results.some(({ codes }) => codes.length === 0)).toBe(true)
  for (const { written } of results) expect(written).toMatch(/^- .*\n- .*$/)
})

it('takes the budget of a block read alone from the size of its group', () => {
  const code = 'a'.repeat(99) + '\n  '
  expect(writeSpent('- ```\n  ' + code.repeat(400) + '```\n- <\\----\n', WORK_FLOOR).codes).toEqual([])
})

const lines = (...values: string[]): object => ({
  type: 'paragraph', children: values.flatMap((value) => [{ type: 'soft_break' }, { type: 'text', value }]).slice(1),
})
const strong = { type: 'paragraph', children: [
  { type: 'emphasis', children: [{ type: 'strong', children: [{ type: 'text', value: '</#h>a' }] }] }, { type: 'text', value: ' b' },
] }

function expectWritten(...children: object[]): string {
  const tree = { type: 'document', astVersion: '3.0', srcByteLength: 0, children } as unknown as DocumentNode
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
  return written.source
}

it.each(['- x', '1. x', '. x'])('escapes %j below a paragraph where it would open a list', (marker) => {
  const blocks = [lines('intro', '```', '%%%', marker), strong]
  expectWritten({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
    children: blocks.map((block) => ({ type: 'list_item', children: [block] })) })
  expectWritten({ type: 'definition_list', children: blocks.flatMap((block) => [
    { type: 'definition_term', children: [{ type: 'text', value: 't' }] }, { type: 'definition_description', children: [block] },
  ]) })
  expectWritten({ type: 'paragraph', children: [{ type: 'text', value: 'a' }, { type: 'footnote_ref', key: 'n', namespace: 'footnote', number: 1 }] },
    { type: 'footnote', key: 'n', namespace: 'footnote', children: [...blocks].reverse() })
})

it('keeps the title of a block that a paragraph would close early', () => {
  const source = expectWritten({ type: 'admonition', kind: 'note', title: [{ type: 'text', value: 'hi! (t)' }],
    children: [lines('</#a> </#b> </#c>'), lines(':::', 'intro'), lines('b!')] })
  expect(source).toContain('hi! (t)')
  expect(source).toContain('\nb!\n')
})

it('keeps the entries of a definition list beside a term that splits', () => {
  const term = (...values: string[]): object => ({ ...lines(...values), type: 'definition_term' })
  const description = (value: string): object => ({ type: 'definition_description', children: [lines(value)] })
  const source = expectWritten({ type: 'definition_list', children: [
    term('Hi!'), description('</#a> </#b> </#c>'), term('x', '***', '***'), description('d!'), term('Ho!'), description('e!'),
  ] })
  for (const kept of ['Hi!', 'd!', 'Ho!', 'e!']) expect(source).toContain(kept)
})

it('keeps the lines of a line block behind one that would close it', () => {
  const line = (value: string): object => ({ type: 'line', children: [{ type: 'text', value }] })
  const source = expectWritten({ type: 'line_block', children: ['intro', '%%%', ':::', '```', 'b!', '</#a> </#b> </#c>'].map(line) })
  expect(source).toContain('\nb!\n')
})

it('keeps a line with a lazy comment in a nested line block', () => {
  const tree = parse('> ::: |\n> hi!\n%% lazy\n> <\\----\n> :::\n')
  const written = writeWithDiagnostics(tree)
  expect(written.source).toContain('> hi!')
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it.each([
  ['block', (id: string) => `${id}\n::: |\n${'a\n'.repeat(1500)}<\\----\n:::\n`],
  ['item', (id: string) => `-${id} ::: |\n${'  a\n'.repeat(1500)}  <\\----\n  :::\n`],
])('reads a line alone without the attributes of its %s', (_, source) => {
  const tree = parse(source(`{#${'a'.repeat(20000)}}`))
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
})

it('keeps the first paragraph of a task item beside one that fails', () => {
  const tree = parse('- [ ] [x] hi!\n- <\\----\n')
  const written = writeWithDiagnostics(tree)
  expect(written.source).toContain('- [ ] [x] hi!')
  expect(format(written.source)).toBe(written.source)
})

it('escapes a marker line below a term of a definition list in an item', () => {
  const definitions = { type: 'definition_list', children: [strong, lines('intro', '```', '%%%', '. x')].flatMap((block) => [
    { ...block, type: 'definition_term' }, { type: 'definition_description', children: [lines('hi!')] },
  ]) }
  const source = expectWritten({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
    children: [{ type: 'list_item', children: [definitions] }] })
  expect(source).toContain(': hi!')
})

// C2-B-169: a backtick run can close in a later cell of its row.
it.each([
  ['beside a tag', '|\\``|``</\\#a>|\n'],
  ['beside a dash', '|\\``|<-\\-``|\n'],
  ['in a quote', '> hi!\n>\n> |\\``|<-\\-``|\n>\n> ho!\n'],
])('keeps the cells of a row with two backtick runs %s', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
  for (const kept of ['hi!', 'ho!']) expect(written.source.includes(kept)).toBe(source.includes(kept))
})

it.each([
  '> | \\`\\` | \\`\\` | \\$`%% | ]_$${^x y^}{~](~} |\n',
  '| $\\` | \\`{_$$_}\\` | -\\-->_ | /{%$`](u)/ |\n',
])('escapes no backtick run that nothing in its row would close in %j', (source) => {
  expect(writeWithDiagnostics(parse(source)).source).toBe(source)
})

// A second fmt drops an escape that nothing in the written line needs.
it.each([
  ['with a caption', '| \\`\\` | \\`\\`</\\#a> | \\` | \\` |\n^ cap!\n'],
  ['before a code span', '| \\`\\` | <-\\-\\`\\` | \\`\\` | \\`\\` | `x`! |\n'],
  ['above a continuation line', '| a\\ | \\`` | <-\\-`` |\n+ x` | | |\n'],
])('keeps the cells of a row %s', (_name, source) => {
  const tree = parse(source)
  const written = writeWithDiagnostics(tree)
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(format(written.source)).toBe(written.source)
})

it('keeps the healthy cells of a table with a line break in their minimal form', () => {
  const cell = (...children: object[]): object => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })
  const text = (value: string): object => ({ type: 'text', value })
  const row = (...children: object[]): object => ({ type: 'table_row', children })
  const source = expectWritten({ type: 'table', columns: [{ type: 'table_column' }, { type: 'table_column' }], children: [{
    type: 'table_body', children: [row(cell(text('*}*}')), cell(text('</#a> </#b> </#c>'), { type: 'hard_break' }, text('$$')))],
  }] })
  expect(source.startsWith('| *}*} |') || source.startsWith(String.raw`| \*}*} |`)).toBe(true)
})

it.each([
  ['behind a hard break', '| a\\ | b |\n+ hi!\\`` | <-\\-`` |\n'],
  ['before a hard break at the end', '| z | b |\n+ hi!\\`` | <-\\-``\\ |\n'],
  ['on a later continuation row', '| a | b |\n+ | c |\n+ hi!\\`` | <-\\-`` |\n'],
])('pairs the backtick runs of the line they are written on, %s', (_name, source) => {
  const { tree, layout } = parseWithLayout(source, { positions: false })
  const written = writeWithDiagnostics(tree, { layout: { nodes: layout.nodes } })
  expect(written.diagnostics).toEqual([])
  expect(treesEqual(parse(written.source), tree)).toBe(true)
  expect(written.source).toContain('hi!')
})

it('repairs a row with very many backticks', () => {
  const written = writeWithDiagnostics(parse(`| ${'x\\`'.repeat(130000)} | \\\`\` | <-\\-\`\` |\n`))
  expect(written.diagnostics).toEqual([])
})

it('reads a long run in front of a code span in linear time', () => {
  const trees = [2000, 32000].map((size) => parse(`| \\\`\` | <-\\-\`\` | ${'\\`'.repeat(size)}x\`y\` |\n`))
  const [small, large] = trees.map((tree) => () => { expect(writeWithDiagnostics(tree).diagnostics).toEqual([]) })
  if (small === undefined || large === undefined) throw new Error('two sizes')
  const { ratio, times } = growthRatio(small, large)
  expect(ratio, times.join(', ')).toBeLessThan(64)
})

it('keeps a healthy cell as authored with and without positions', () => {
  const source = '| \\----> |\n+ x |\n| \\*a* *a |\n'
  for (const positions of [true, false]) {
    const { tree, layout } = parseWithLayout(source, { positions })
    expect(writeWithDiagnostics(tree, { layout }).source).toBe(source)
  }
})

it('counts the line behind a hard break that holds only a symbol', () => {
  const { tree, layout } = parseWithLayout('| hi!\\`` | b |\n+ | <-\\-``\\ |\n', { positions: false })
  const cell = [...JSON.stringify(tree).matchAll(/"hard_break"/g)]
  expect(cell).toHaveLength(1)
  const edited = JSON.parse(JSON.stringify(tree).replace('{"type":"hard_break"}', '{"type":"hard_break"},{"type":"symbol","name":"smile"}')) as DocumentNode
  const written = writeWithDiagnostics(edited, { layout: { nodes: layout.nodes } })
  expect(treesEqual(parse(written.source), edited)).toBe(true)
  expect(written.source).toContain('hi!')
})

it.each([
  '| {k=\\"{"}^[%%[^][] | b |\n', '| {k=\\"{"}`a`^[%%[^][] |\n', '| a |\n^ {k=\\"{"}^[%%[^][]\n', '= {k=\\"{"}^[%%[^][]\n',
  '| \\<name> | {k=\\"{"}^[%%[^][] |\n',
])('keeps the smart quote inside a quoted attribute shape: %j', (source) => {
  const written = writeWithDiagnostics(parse(source))
  expect(written.diagnostics).toEqual([])
  expect(written.source).toBe(source)
})

it('tries no other spelling of the quote where the group reads back and only its attributes are lost', () => {
  const source = '{k=\\"{"}'
  const tree = parse(source)
  const paragraph = tree.children[0]
  if (paragraph?.type !== 'paragraph' || paragraph.children[1]?.type !== 'smart_punctuation') throw new Error('test shape')
  paragraph.children[1].attrs = { keyValues: [['x', 'y']] }
  for (const layout of [true, false]) {
    const expected = writeSpent(source, 0, tree, layout)
    expect(expected.codes).toEqual(['field-unspellable'])
    expect(writeSpent(source, WORK_FLOOR - 40, tree, layout)).toEqual(expected)
  }
})

it('restores a quote whose own lost attribute hides that it is lost', () => {
  const source = '= {k=\\"{"}^[%%[^][]\n'
  const tree = parse(source)
  const heading = tree.children[0]
  if (heading?.type !== 'heading' || heading.children[1]?.type !== 'smart_punctuation') throw new Error('test shape')
  heading.children[1].attrs = { keyValues: [['x', 'y']] }
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe(source)
  expect(written.diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', '/children/0/children/1/attrs']])
})

it('keeps the restored quote where the budget ends in the lint', () => {
  const source = '= {k=\\"{"}^[%%[^][]'
  const results = Array.from({ length: 400 }, (_, left) => writeSpent(source, WORK_FLOOR - left))
  const enough = results.findIndex(({ written }) => written === source)
  expect(results[enough]?.codes).toEqual(['writer-refused'])
  expect(results.slice(enough).every(({ written }) => written === source)).toBe(true)
  expect(results.at(-1)?.codes).toEqual([])
})
