import { expect, it } from 'vitest'
import type { TextNode } from '../src/ast.ts'
import { blockTicks, blockTicksOf } from '../src/write-escaped-ticks.ts'
import { type DocumentNode, parse, treesEqual, writeWithDiagnostics } from '../public/index.ts'

/** The tree of `source` and the inline content of the cells of its last row. */
function lastRow(source: string): { tree: DocumentNode, cells: TextNode[][] } {
  const tree = parse(source)
  const group = tree.children[0]?.type === 'table' ? tree.children[0].children.at(-1) : undefined
  const row = group !== undefined && 'children' in group ? group.children.at(-1) : undefined
  if (row?.type !== 'table_row') throw new Error(source)
  const cells = row.children.map((cell) => {
    const [content] = cell.children
    return content?.type === 'cell_paragraph' ? content.children.filter((node) => node.type === 'text') : []
  })
  return { tree, cells }
}

it('C2-I-034: only the backticks of a valid attribute block are found', () => {
  expect(blockTicks('` {k="`"} {k "`" {a} {#i t="``"}')).toEqual(new Set([6, 28, 29]))
  expect(blockTicks('{k="}`"} {k={`}')).toEqual(new Set([5, 13]))
})

it('C2-A-040: an attribute block across two texts holds the backticks of both', () => {
  const [a, b, c]: TextNode[] = ['{k="`', '`"}`', '"`"}'].map((value) => ({ type: 'text', value }))
  if (a === undefined || b === undefined || c === undefined) throw new Error()
  expect(blockTicksOf([a, b, c], new Set([b]))).toEqual(new Map([[a, new Set([4])], [b, new Set([0])]]))
})

it.each([1, 4])('C2-A-040, C2-W-088: the block stays as it is where its text is split at %d', (at) => {
  const { tree, cells } = lastRow('| {k="`"}[](`) | {k="`"} \\`\\` \\`\\` |{t="``|"}\n')
  const text = cells[1]?.[0]
  if (text === undefined) throw new Error()
  const { value } = text
  const parts = [value.slice(0, at), value.slice(at)].map((part): TextNode => ({ type: 'text', value: part }))
  const table = JSON.parse(JSON.stringify(tree, (_, field: unknown) =>
    Array.isArray(field) && field.includes(text) ? parts : field)) as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(table)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source), tree), source).toBe(true)
})

const BRACED = '| {k="}``"} {k="\\`"} \\` | {k="`"} `c` [](`) |{t="\\`|"}\n'

it('C2-W-151: the blanks at the end of a cell put no backslash in its attribute blocks', () => {
  const { tree, cells } = lastRow(BRACED)
  const last = cells[0]?.at(-1)
  if (last !== undefined) last.value += ' '
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics).toEqual([])
  expect(treesEqual(parse(source), parse(BRACED)), source).toBe(true)
})

it('C2-W-117: a table behind a block that is left out keeps its text', () => {
  const tree = parse(BRACED)
  tree.children.unshift({ type: 'paragraph', children: [] })
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0'])
  expect(treesEqual(parse(source), parse(BRACED)), source).toBe(true)
})

it('C2-W-117: a cell whose text the escapes change is reported beside a lost column', () => {
  const tree = parse('| a |\n| {k="`"}\\` | {k="`"} \\`\\`{k="`"}[](`) |{t="`|"}\n')
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(treesEqual(parse(source), tree)).toBe(false)
  expect(diagnostics.map(({ path }) => path)).toContain('/children/0/children/0/children/1')
})

it('C2-W-117: the href of a reference that differs from its definition stays reported beside such a row', () => {
  const tree = parse('[r]: u\n\n[a][r]\n\n| {k="`"}[](`) | {k="`"} \\`\\` \\`\\` |{t="``|"}\n')
  const changed = JSON.parse(JSON.stringify(tree, (_, value: unknown) =>
    typeof value === 'object' && value !== null && 'type' in value && value.type === 'link' && 'key' in value ? { ...value, href: 'v' } : value)) as DocumentNode
  const { diagnostics } = writeWithDiagnostics(changed)
  expect(diagnostics.map(({ path }) => path)).toEqual([expect.stringMatching(/\/href$/)])
})

const SPLIT = '| {k="`"}[](`) | {k="`"} \\`\\` \\`\\` |{t="``|"}\n'

it('C2-W-117: a lost field of a text hides no changed text of its cell', () => {
  const { tree, cells } = lastRow(SPLIT)
  const text = cells[1]?.[0]
  if (text === undefined) throw new Error()
  text.attrs = { id: 'a' }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics.map(({ code, path }) => [code, path?.endsWith('/attrs')])).toEqual([['field-unspellable', true]])
  expect(treesEqual(parse(source), parse(SPLIT)), source).toBe(true)
})

it('C2-W-151: a tab at the end of a cell is no loss of the cell', () => {
  const { tree, cells } = lastRow(SPLIT)
  const text = cells[1]?.[0]
  if (text === undefined) throw new Error()
  text.value = '` ``\t'
  const { source, diagnostics } = writeWithDiagnostics(tree)
  expect(diagnostics, source).toEqual([])
})

it('C2-W-124: a changed text is reported at its value', () => {
  const { tree, cells } = lastRow(SPLIT)
  const text = cells[1]?.[0]
  if (text === undefined) throw new Error()
  const value = text.value.replace('`', '\\`')
  const at = value.indexOf('\\') + 1
  const parts = [value.slice(0, at), value.slice(at)].map((part): TextNode => ({ type: 'text', value: part }))
  const table = JSON.parse(JSON.stringify(tree, (_, field: unknown) =>
    Array.isArray(field) && field.includes(text) ? parts : field)) as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(table)
  expect(diagnostics.map(({ code, path }) => [code, path]), source).toEqual([
    ['field-unspellable', '/children/0/children/0/children/0/children/1/children/0/children/1/value']])
})

it('C2-W-011: two changed texts of a cell are reported at the cell', () => {
  const { tree, cells } = lastRow(SPLIT)
  const text = cells[1]?.[0]
  if (text === undefined) throw new Error()
  const block = '{k="\\`"} '
  const at = block.indexOf('\\') + 1
  const parts = [block.slice(0, at), block.slice(at), block.slice(0, at), `${block.slice(at)}\`\` \`\``]
    .map((part): TextNode => ({ type: 'text', value: part }))
  const table = JSON.parse(JSON.stringify(tree, (_, field: unknown) =>
    Array.isArray(field) && field.includes(text) ? parts : field)) as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(table)
  expect(diagnostics.map(({ code, path }) => [code, path]), source).toEqual([
    ['structure-unspellable', '/children/0/children/0/children/0/children/1/children/0']])
})
