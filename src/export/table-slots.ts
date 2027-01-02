// Where the cells of a table stand in an export, which has no spans: each cell in the column it starts in, and an empty
// slot wherever a cell covers one (C2-A-093, C2-B-172).
import type { TableCellNode, TableNode, TableRowNode } from '../ast.ts'
import { CountedPlacement, MarkedTableGrid } from '../table-grid.ts'

type TableGroup = Exclude<TableNode['children'][number], { type: 'comment' }>

export interface PlacedCell {
  cell: TableCellNode
  /** The column of the table grid that the cell starts in. */
  column: number
  /** The slot of the written row that the cell takes. */
  slot: number
}

export interface PlacedRow {
  row: TableRowNode
  group: TableGroup
  cells: PlacedCell[]
}

export interface PlacedTable {
  rows: PlacedRow[]
  /** The slots that the cells and their spans take. */
  width: number
}

/** The cells of the table in order. Their columns count the slots of spans, with or without marks for them. */
function placedRows(table: TableNode): PlacedRow[] {
  const grid = MarkedTableGrid.of(table)
  const rows: PlacedRow[] = []
  for (const group of table.children) {
    if (group.type === 'comment') continue
    const placement = new CountedPlacement()
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      placement.startRow(row.children)
      const cells = row.children.map((cell, at) => {
        const column = grid?.column(rows.length, at) ?? placement.place(cell)
        return { cell, column, slot: column }
      })
      rows.push({ row, group, cells })
    }
  }
  return rows
}

/** Past the declared columns only those that a cell starts in take a slot, so a large count writes no slots. */
export function placeTable(table: TableNode): PlacedTable {
  const declared = table.columns.length
  const rows = placedRows(table)
  const further = new Set<number>()
  let width = 0
  for (const { cells } of rows) {
    for (const { cell, column } of cells) {
      if (column >= declared) further.add(column)
      else width = Math.max(width, Math.min(declared, column + (cell.colspan ?? 1)))
    }
  }
  if (further.size === 0) return { rows, width }
  const slots = new Map([...further].sort((a, b) => a - b).map((column, at) => [column, declared + at]))
  for (const { cells } of rows) for (const placed of cells) placed.slot = slots.get(placed.column) ?? placed.column
  return { rows, width: declared + further.size }
}
