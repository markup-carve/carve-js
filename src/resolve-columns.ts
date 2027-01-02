// The alignment each table column takes from its head and its column specification (C2-B-213, C2-A-089).
import type { TableCellNode, TableNode } from './ast.ts'
import { isCompactEmptyColumn } from './ast-table.ts'
import type { Walk } from './resolve.ts'
import { CountedPlacement, MarkedTableGrid } from './table-grid.ts'

/** The cells of the head rows of a table without a grid, each with the column it is written in. */
function headCells(table: TableNode): [TableCellNode, number][] {
  const out: [TableCellNode, number][] = []
  for (const group of table.children) {
    if (group.type !== 'table_head') continue
    const placement = new CountedPlacement()
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      placement.startRow(row.children)
      for (const cell of row.children) out.push([cell, placement.place(cell)])
    }
  }
  return out
}

/**
 * C2-B-213: the mark each column takes from the head, on one axis: that of the last header cell in the head that starts
 * in the column and has one. A data cell there keeps its mark to itself, and a wide cell marks only its first column.
 * `grid` places the cells of a supplied table with span marks; any other table is placed row by row, as it is written.
 */
export function headMarks<F extends 'align' | 'valign'>(table: TableNode, field: F, grid: MarkedTableGrid | undefined): TableCellNode[F][] {
  const marks: TableCellNode[F][] = []
  for (const [cell, column] of grid?.headCells() ?? headCells(table)) {
    if (cell.header && cell[field] !== undefined) marks[column] = cell[field]
  }
  return marks
}

/**
 * C2-B-213, C2-A-089: on each axis the resolved alignment of a column is the mark of its header cell, or else what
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
