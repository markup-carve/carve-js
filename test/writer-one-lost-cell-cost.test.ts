// C2-W-088: one cell that a pipe table cannot hold costs the other rows no further write and no comparison of their letters.
import { describe, expect, it, vi } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { buildSource } from '../src/ast-blocks.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'
import { cellValue } from '../src/write-cell-values.ts'
import { constructsOf } from '../src/write-live-constructs.ts'

vi.mock('../src/ast-blocks.ts', async (load) => {
  const actual = await load<typeof import('../src/ast-blocks.ts')>()
  return { ...actual, buildSource: vi.fn(actual.buildSource) }
})
vi.mock('../src/write-cell-values.ts', async (load) => {
  const actual = await load<typeof import('../src/write-cell-values.ts')>()
  return { ...actual, cellValue: vi.fn(actual.cellValue) }
})
vi.mock('../src/write-live-constructs.ts', async (load) => {
  const actual = await load<typeof import('../src/write-live-constructs.ts')>()
  return { ...actual, constructsOf: vi.fn(actual.constructsOf) }
})

const ROWS = 40
const LOST = '<p>a</p><p>b</p>'

const ROWS_OF: Record<string, (at: number) => string> = {
  'equal rows': () => '<td><code>employee_0</code></td><td>Name 0: <b>bold</b> text</td>',
  'varied rows': (at) => `<td><code>employee_${at}</code></td><td>Name ${at}: <b>bold</b> text</td>`,
  'rows with escapes': (at) => `<td><code>e_${at}</code></td><td>~x~ =x= _x_ ${at} | ^ \\ "q" ...</td>`,
  'rows with a link': (at) => `<td><code>e_${at}</code></td><td><a href="/u${at}">n</a></td>`,
}

const page = (first: string, row: (at: number) => string): string =>
  `<ul><li>x</li></ul><table><tr><td>${first}</td><td>x</td></tr>${Array.from({ length: ROWS }, (_, at) => `<tr>${row(at)}</tr>`).join('')}</table>`

/** How often an action writes, reads and compares each row, by the one code span in it. */
function workPerRow(act: () => unknown): { writes: number, reads: number, compares: number } {
  const spies = [vi.mocked(cellValue), vi.mocked(buildSource), vi.mocked(constructsOf)] as const
  for (const spy of spies) spy.mockClear()
  act()
  const [values, parses, walks] = spies
  return {
    writes: values.mock.calls.filter(([, node]) => node.type === 'code').length / ROWS,
    reads: parses.mock.calls.reduce((sum, [source]) => sum + (source.match(/`e/gu) ?? []).length, 0) / ROWS,
    compares: walks.mock.calls.filter(([{ node }]) => node.type === 'code').length / ROWS,
  }
}

describe.each(Object.entries(ROWS_OF))('one lost cell above %s', (_name, row) => {
  const treeOf = (first: string): DocumentNode => importDocument(page(first, row), { from: 'html' }).tree
  const plain = treeOf('a')
  const whole = workPerRow(() => writeWithDiagnostics(plain))
  const tree = treeOf(LOST)
  const lossy = workPerRow(() => {
    expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/1/children/0/children/0/children/0'])
  })

  it('writes each row as often as without it', () => {
    expect(whole.writes).toBeGreaterThan(0)
    expect(lossy.writes).toBe(whole.writes)
  })

  it('reads each row once more and compares no letters of it', () => {
    expect(lossy.reads).toBeLessThanOrEqual(whole.reads + 1)
    expect(lossy.compares).toBe(0)
  })
})
