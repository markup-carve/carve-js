// The alignment each table column takes from its head and its column specification (C2-B-213, C2-A-089).
import type { TableCellNode, TableNode, TableRowNode } from './ast.ts'
import { isCompactEmptyColumn } from './ast-table.ts'
import type { Walk } from './resolve.ts'
import { ageCovered, coverBelow, hasMark, MarkedTableGrid, skipCovered } from './table-grid.ts'

/** The marks of one head row of a table without span marks, each at the column its cell starts in (C2-A-092). */
function rowMarks<F extends 'align' | 'valign'>(row: TableRowNode, field: F, covered: number[], marks: TableCellNode[F][]): void {
  let column = 0
  for (const cell of row.children) {
    column = skipCovered(covered, column)
    const mark = cell[field]
    if (mark !== undefined) marks[column] = mark
    column = coverBelow(covered, cell, column)
  }
  ageCovered(covered, column)
}

/** The marks of one head row of a parsed table with span marks, where every cell starts at its index (C2-B-174). */
function indexMarks<F extends 'align' | 'valign'>(row: TableRowNode, field: F, _covered: number[], marks: TableCellNode[F][]): void {
  row.children.forEach((cell, at) => {
    const mark = cell[field]
    if (mark !== undefined) marks[at] = mark
  })
}

/**
 * C2-B-213: the mark each column takes from the head, on one axis: that of the last head cell
 * that starts in the column and has one. A cell that spans several columns marks only the first.
 * `grid` places the cells of a supplied table with span marks; in a parsed one every cell starts at its index
 * (C2-B-174), and only a table without marks places them by their counts.
 */
export function headMarks<F extends 'align' | 'valign'>(table: TableNode, field: F, grid: MarkedTableGrid | undefined): TableCellNode[F][] {
  const marks: TableCellNode[F][] = []
  if (grid !== undefined) {
    for (const [cell, column] of grid.headCells()) if (cell[field] !== undefined) marks[column] = cell[field]
    return marks
  }
  const place = hasMark(table) ? indexMarks : rowMarks
  for (const group of table.children) {
    if (group.type !== 'table_head') continue
    const covered: number[] = []
    for (const row of group.children) if (row.type === 'table_row') place(row, field, covered, marks)
  }
  return marks
}

/**
 * C2-B-213, C2-A-089: on each axis the resolved alignment of a column is the mark of its head cell, or else what
 * `aligns` or `valigns` spelled.
 */
export function alignColumns(table: TableNode, walk: Walk): void {
  const grid = walk.supplied ? MarkedTableGrid.of(table) : undefined
  if (grid !== undefined) {
    grid.deriveSpans()
    walk.resolution.tableGrids.set(table, grid)
  }
  const columns = table.columns
  if (columns.length === 0) return
  const fromHead = headMarks(table, 'align', grid)
  const verticalFromHead = headMarks(table, 'valign', grid)
  columns.forEach((column, at) => {
    const align = fromHead[at] ?? column.align
    const valign = verticalFromHead[at] ?? column.valign
    if (isCompactEmptyColumn(column) && (align !== undefined || valign !== undefined)) {
      column = { type: 'table_column' }
      columns[at] = column
    }
    if (align === undefined) delete column.resolvedAlign
    else column.resolvedAlign = align
    if (valign === undefined) delete column.resolvedValign
    else column.resolvedValign = valign
  })
}
