import type { Event, Token } from 'micromark-util-types'
import { trimSpaceTabEnd } from '../../src/source.ts'
import { byteOffsetTable, type ImportDiagnostic } from './kit.ts'

interface ExcessRow { row: Token, number: number, cells: (Token | undefined)[] }

/** The body rows with more cells than their header; an excess cell without content is `undefined`. */
function excessRows(events: readonly Event[]): ExcessRow[] {
  const found: ExcessRow[] = []
  let columns = 0
  let row = 0
  let cell = 0
  let excess: ExcessRow['cells'] = []
  for (const [kind, token] of events) {
    if (kind === 'exit') {
      if (token.type === 'tableRow' && excess.length > 0) found.push({ row: token, number: row, cells: excess })
      continue
    }
    if (token.type === 'table') columns = row = 0
    else if (token.type === 'tableHeader') columns++
    else if (token.type === 'tableRow') { row++; cell = 0; excess = [] }
    else if (token.type === 'tableData' && ++cell > columns) excess.push(undefined)
    else if (token.type === 'tableContent' && excess.length > 0) excess[excess.length - 1] = token
  }
  return found
}

/** C2-T-085: GFM drops the cells of a row beyond its header, so each such row is reported with their source. */
export function excessCellLosses(events: readonly Event[], input: string, originalOffset: (at: number) => number):
  ImportDiagnostic[] {
  const rows = excessRows(events)
  if (rows.length === 0) return []
  const bytes = byteOffsetTable(input)
  const source = ({ start, end }: Token): string => input.slice(originalOffset(start.offset), originalOffset(end.offset))
  return rows.map(({ row, number, cells }) => {
    const start = originalOffset(row.start.offset)
    const end = start + trimSpaceTabEnd(source(row)).length
    const dropped = cells.map(cell => cell === undefined ? '' : source(cell)).join(' | ')
    return { code: 'import-structure-repaired', severity: 'warning', channel: 'render-loss',
      message: `Table row ${number} has more cells than its header; dropped: ${dropped}`, foreignType: 'tableRow',
      sourceLine: row.start.line, fidelity: 'degraded', confidence: 'exact',
      range: { startOffset: bytes[start] ?? start, endOffset: bytes[end] ?? end } }
  })
}
