// C2-A-093, C2-A-162: a table can hold counts that its marks spell beside imported ones, and only the first are results.
import { describe, expect, it } from 'vitest'
import { createSourcePatch, type DocumentNode, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { treeKey, TreeKeys } from '../src/ast-json.ts'
import { expectBuiltInputScansLinearly, perfIt } from './helpers/scaling.ts'

type Fields = Record<string, unknown>

/** `<` and `^` are marks; any other word is a text, with its colspan and rowspan behind a colon. A word of marks takes them too. */
function cell(word: string): Fields {
  const [text = '', counts = ''] = word.split(':')
  const [colspan = 0, rowspan = 0] = counts.split(',').map(Number)
  const span = { '<': 'colspan', '^': 'rowspan' }[text]
  return {
    type: 'table_cell', header: false,
    children: span === undefined ? [{ type: 'cell_paragraph', children: [{ type: 'text', value: text }] }] : [],
    ...(span !== undefined && { span }), ...(colspan > 0 && { colspan }), ...(rowspan > 0 && { rowspan }),
  }
}

function table(rows: string[], columns = 3): DocumentNode {
  const children = rows.map((row) => ({ type: 'table_row', children: row.split(' ').map(cell) }))
  const body = { type: 'table_body', children }
  const node = { type: 'table', columns: Array.from({ length: columns }, () => ({ type: 'table_column' })), children: [body] }
  return { type: 'document', astVersion: '3.0', children: [node] } as unknown as DocumentNode
}

const bare = (rows: string[]): string[] => rows.map((row) => row.replace(/:[\d,]+/gu, ''))

describe('span counts in tree equality', () => {
  it.each<[string, string[], boolean]>([
    ['a colspan its mark gives', ['a:2 < b', 'c d e'], true],
    ['a rowspan its mark gives', ['a:0,2 b', '^ c'], true],
    ['both, and a count of 1', ['a:2,1 < b', 'c:0,2 d:1 e', '^ f g'], true],
    ['an imported colspan beside a mark', ['a < b', 'c:2 d'], false],
    ['an imported rowspan beside a mark', ['a < b:0,2', 'c d'], false],
    ['a rowspan its mark gives behind an imported colspan', ['a:2 b:0,2', 'c d ^'], false],
    ['a rowspan above a mark that joins nothing', ['a:2,2 < b', '^ c d'], false],
    ['a count on a joined mark', ['a < <:2'], false],
    ['a count on a joined mark beside an imported one', ['a < <:2', 'c:2 d'], false],
  ])('compares %s', (_name, rows, same) => {
    const tree = table(rows)
    const other = table(bare(rows))
    expect(treesEqual(tree, other)).toBe(same)
    expect(treesEqual(other, tree)).toBe(same)
    expect(treeKey(tree) === treeKey(other)).toBe(same)
    const keys = new TreeKeys()
    expect(keys.key(tree) === keys.key(other)).toBe(same)
  })

  it.each([0, 300])('judges a count below %i quotes', (depth) => {
    const quoted = (node: DocumentNode): DocumentNode => {
      let children = node.children
      for (let level = 0; level < depth; level++) children = [{ type: 'block_quote', children }] as DocumentNode['children']
      return { ...node, children }
    }
    expect(treesEqual(quoted(table(['a:2 < b'])), quoted(table(['a < b'])))).toBe(true)
    expect(treesEqual(quoted(table(['a < b', 'c:2 d'])), quoted(table(['a < b', 'c d'])))).toBe(false)
  })

  it('judges a count its mark gives the same beside an imported one', () => {
    expect(treesEqual(table(['a:3 b', 'c:2 < d', 'e:0,2 f g', '^ h i']), table(['a:3 b', 'c < d', 'e f g', '^ h i']))).toBe(true)
  })

  it('judges a count on a joined mark the same with and without an imported span', () => {
    const joined = (count: string, last: string): DocumentNode => table([`a <${count} <`, last])
    for (const last of ['b c d', 'b:2 c']) expect(treesEqual(joined(':2', last), joined('', last))).toBe(false)
  })

  it('reads a mark across a comment in the table', () => {
    const tree = parse('| a |\n%% note\n| ^ |\n')
    const other = JSON.parse(JSON.stringify(tree).replace(',"rowspan":2', '').replace('"rowspan":2,', '')) as DocumentNode
    expect(JSON.stringify(other)).not.toContain('"rowspan":2')
    expect(treesEqual(tree, other)).toBe(true)
  })

  it('judges a cell the tree uses twice in each of its places', () => {
    const tree = table(['a:2 <', 'b c'])
    type Rows = { children: { children: Fields[] }[] }
    const rows = (node: DocumentNode): Fields[] => (node.children[0] as unknown as Rows).children[0]!.children
    rows(tree)[1]!['children'] = [(rows(tree)[0]!['children'] as Fields[])[0], cell('c')]
    const copy = JSON.parse(JSON.stringify(tree)) as DocumentNode
    expect(treesEqual(tree, copy)).toBe(true)
    delete (rows(copy)[1]!['children'] as Fields[])[0]!['colspan']
    expect(treesEqual(tree, copy)).toBe(false)
  })

  it('finds the neighbor of a mark behind a count past the exact integers', () => {
    const wide = 2 ** 53
    expect(treesEqual(table([`a:${wide} b:2 <`]), table([`a:${wide} b <`]))).toBe(true)
  })

  it('tells columns apart behind counts that differ far above 2^30', () => {
    const rows = (first: number, second: number, count: string): DocumentNode => table([`a:${first} b${count}`, `c:${second} ^`, 'd <'])
    for (const wide of [2 ** 40, 2 ** 51, 2 ** 53 - 100]) {
      expect(treesEqual(rows(wide, wide, ':0,2'), rows(wide, wide, ''))).toBe(true)
      expect(treesEqual(rows(wide, wide + 1, ':0,2'), rows(wide, wide + 1, ''))).toBe(false)
    }
  })

  it('reads no inherited count', () => {
    const rows = ['a b:0,2', 'c ^']
    const tree = table(rows)
    const node = tree.children[0]
    const row = node?.type === 'table' && node.children[0]?.type === 'table_body' ? node.children[0].children[0] : undefined
    if (row?.type !== 'table_row') throw new Error('no row')
    Object.setPrototypeOf(row.children[0], { colspan: 2 })
    expect(treesEqual(tree, table(bare(rows)))).toBe(true)
  })

  it.each(['table', 'table_body', 'table_row', 'table_cell'])('compares no position of a %s that inherits its type', (type) => {
    const inherited = (offset: number): DocumentNode => JSON.parse(JSON.stringify(table(['a:2 < b', 'c d e'])), (_key, value: Fields) => {
      if (value?.['type'] !== type) return value
      const { type: _type, ...own } = value
      if (type === 'table_cell') delete own['colspan']
      return Object.assign(Object.create({ type }) as object, own, { pos: { start: offset, end: offset } })
    }) as DocumentNode
    expect(treesEqual(inherited(1), inherited(2))).toBe(true)
  })

  it('places every cell behind counts past the safe integers', () => {
    const rows = [`a:${2 ** 53} b:${2 ** 53} c < d:0,2`, `e:${2 ** 53} f`]
    expect(treesEqual(table(rows), table(rows))).toBe(true)
    expect(treesEqual(table([`${rows[0]}`, 'e f']), table(rows))).toBe(false)
  })

  it.each<[string, (lists: Record<'groups' | 'rows' | 'cells', Fields[]>) => void]>([
    ['cell', ({ cells }) => { delete cells[0] }],
    ['row', ({ rows }) => { delete rows[1] }],
    ['group', ({ groups }) => { groups.length = 3 }],
  ])('compares a table whose %s list has a hole', (_name, cut) => {
    const sparse = (rows: string[]): DocumentNode => {
      const tree = table(rows)
      const groups = (tree.children[0] as unknown as { children: Fields[] }).children
      const held = groups[0]?.['children'] as Fields[]
      cut({ groups, rows: held, cells: held[0]?.['children'] as Fields[] })
      return tree
    }
    const tree = sparse(['b a:2 < c', 'd e', 'f:2 g'])
    expect(treesEqual(tree, sparse(['b a:2 < c', 'd e', 'f:2 g']))).toBe(true)
    expect(treesEqual(tree, sparse(['b a < c', 'd e', 'f:2 g']))).toBe(true)
    expect(treesEqual(tree, sparse(['b a:2 < c', 'd e', 'f g']))).toBe(false)
  })

  it('tells a missing row from an empty one in both directions', () => {
    const [sparse, dense] = [table(['a:0,2', 'x', '^']), table(['a:0,2', 'x', '^'])].map((tree) => {
      const node = tree.children[0]
      const rows = node?.type === 'table' && node.children[0]?.type === 'table_body' ? node.children[0].children : []
      return { tree, rows }
    })
    delete sparse!.rows[1]
    dense!.rows[1] = { type: 'table_row', children: [] }
    expect(treesEqual(sparse!.tree, dense!.tree)).toBe(false)
    expect(treesEqual(dense!.tree, sparse!.tree)).toBe(false)
  })

  it('compares tables that are no valid tree', () => {
    const broken = { type: 'table', children: [{ children: [{ children: [{ type: 'table_cell', span: 'colspan', colspan: 'x' }, null] }, null] }, 1] }
    expect(treesEqual(broken as never, structuredClone(broken) as never)).toBe(true)
  })
})

describe('an edit that adds a span', () => {
  it.each(['colspan', 'rowspan'])('does not report a patch without edits for a %s', (field) => {
    const source = '| a | < | x |\n| c | d | e |\n| f | g | h |\n'
    const read = parseWithLayout(source)
    const target = structuredClone(read.tree) as DocumentNode
    const body = target.children[0]?.type === 'table' ? target.children[0].children[0] : undefined
    const row = body?.type === 'table_body' ? body.children[1] : undefined
    if (row?.type !== 'table_row') throw new Error('no row')
    Object.assign(row.children[0]!, { [field]: 2 })
    const result = createSourcePatch({ source, tree: read.tree, layout: read.layout }, target)
    expect(result.status).toBe('unresolved')
  })

  it('writes imported spans as marks beside the marks of the table', () => {
    const report = writeWithDiagnostics(table(['a < b', 'c:2 d', 'e:0,2 f g', 'h i']))
    expect(report.diagnostics).toEqual([])
    expect(report.source).toBe('| a | < | b |\n| c | < | d |\n| e | f | g |\n| ^ | h | i |\n')
  })
})

it('takes no slot per column or row of a large span', () => {
  const tree = (count: string): DocumentNode => table([`a:1000000000,1000000000 b:0,2`, `c <${count}`, 'd'], 1)
  expect(treesEqual(tree(''), tree(''))).toBe(true)
  expect(treesEqual(tree(''), tree(':2'))).toBe(false)
})

describe('the cost of row spans side by side', () => {
  const trees = new Map<string, DocumentNode>()
  const spans = (count: number, last: (at: number) => number): string =>
    Array.from({ length: count }, (_, at) => `a:0,${last(at) + 2}`).join(' ')
  const lines = (count: number, line: string): string[] => Array.from({ length: count }, () => line)

  perfIt.each<[string, (count: number) => string[]]>([
    ['that end in the same row', (count) => [spans(count, () => count), ...lines(count, 'b')]],
    ['that end from the left', (count) => [spans(count, (at) => at), ...lines(count, 'b')]],
    ['that end from the right', (count) => [spans(count, (at) => count - at), ...lines(count, 'b')]],
    ['around a gap that short spans fill', (count) =>
      [`${spans(count, () => count)} b ${spans(count, () => count)}`, ...lines(count, 'b:0,2 c')]],
  ])('grows with the cells: %s', (_name, rows) => {
    expectBuiltInputScansLinearly((key) => { treesEqual(trees.get(key)!, trees.get(key)!) }, (count) => {
      const key = ' '.repeat(count)
      trees.set(key, table([...rows(count), 'a <'], 1))
      return key
    }, { label: 'row spans side by side', smallRepeats: 1000, largeRepeats: 4000, minSampleMs: 50 })
  })
})
