import { expect, it } from 'vitest'
import { lint } from './lint.ts'

// Port of carve-rs 0.1.14 tests/a_continuation_cell_past_the_last_column_is_a_new_cell.rs,
// lint_reports_the_row_on_the_plus_line.
it('reports a continuation row that adds a cell past the last column from its plus sign (carve#7117)', () => {
  const found = (source) => lint(source).filter((entry) => entry.code === 'table-row-cell-count')
    .map((entry) => [entry.range.startOffset, entry.message])
  expect(found('| a | b |\n+ c | d | e |\n')).toEqual([[10,
    'This table row has 3 cells; the first row has 2. Add or remove a cell to match the table.']])
  expect(found('> | a | b |\n> | c | d |\n> + e | f | g |\n').map(([start]) => start)).toEqual([26])
  expect(found('| a | b |\n+ c | d |\n')).toEqual([])
})

it('names the cells a short row had before the continuation row that completes it (carve-js#7079)', () => {
  const found = (source) => lint(source).filter((entry) => entry.code === 'table-row-cell-count')
    .map((entry) => [entry.range.startOffset, entry.message])
  const message = (cells, width) =>
    `This table row has ${cells} cells; the first row has ${width}. Add or remove a cell to match the table.`
  expect(found('|= A |= B |\n| a |\n+ d | 4 |\n')).toEqual([[18, message(1, 2)]])
  expect(found('| a | b | c |\n| d |\n+ | e |\n+ | | f |\n')).toEqual([[20, message(1, 3)]])
  // A row that still differs from the first row keeps its own count.
  expect(found('| a | b |\n| c |\n+ | d | e |\n')).toEqual([[16, message(3, 2)]])
  expect(found('| a | b | c |\n| d |\n+ | e |\n')).toEqual([[20, message(2, 3)]])
  expect(found('| a |\n+ | b |\n')).toEqual([[6, message(2, 1)]])
})
