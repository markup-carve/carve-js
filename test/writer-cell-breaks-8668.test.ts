// C2-W-117: each break of a cell that does not read back is reported at its own path.
import { expect, it } from 'vitest'
import type { DocumentNode, Inline, TableCellNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const ROW = '/children/0/children/0/children/0/children/'
const text = (value: string): Inline => ({ type: 'text', value })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const [a, b, c] = [text('a'), text('b'), text('c')]

function write(...cells: Inline[][]): [string, string[]] {
  const children = cells.map((content): TableCellNode => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: content }] }))
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: cells.map(() => ({ type: 'table_column' })),
    children: [{ type: 'table_body', children: [{ type: 'table_row', children }] }] }] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code[0]} ${path?.replace(ROW, '').replaceAll('/children/', '/')}`)]
}

it.each<[string, Inline[][], string[]]>([
  ['| a b c |\n', [[a, soft, b, soft, c]], ['s 0/0/1', 's 0/0/3']],
  ['| a b\\ c |\n', [[a, soft, b, hard, c]], ['s 0/0/1', 's 0/0/3']],
  ['| a `b` c d |\n', [[a, soft, { type: 'code', value: 'b' }, soft, c, soft, text('d')]], ['s 0/0/1', 's 0/0/3', 's 0/0/5']],
  ['| a b | a b c |\n', [[a, soft, b], [a, soft, b, soft, c]], ['s 0/0/1', 's 1/0/1', 's 1/0/3']],
  ['| %% x b |\n', [[{ type: 'comment', form: 'line', value: 'x' }, soft, b]], ['f 0/0/0/value', 's 0/0/1', 'f 0/0/2/value']],
  ['| a %% x b c |\n', [[a, { type: 'comment', form: 'line', value: 'x' }, soft, b, soft, c]], ['f 0/0/1/value', 's 0/0/2', 'f 0/0/3/value', 's 0/0/4', 'f 0/0/5/value']],
  ['| *a b* c |\n', [[{ type: 'strong', children: [a, soft, b] }, soft, c]], ['s 0/0/0/1', 's 0/0/1']],
  ['| a b\\  |\n', [[a, soft, b, hard]], ['s 0/0/1']],
  ['| a\\  |\n', [[a, hard]], []],
  ['| a\\  |\n', [[{ type: 'small_caps', children: [a, hard] }]], ['s 0/0/0']],
])('reports the breaks of %j', (source, cells, losses) => {
  expect(write(...cells)).toEqual([source, losses])
})
