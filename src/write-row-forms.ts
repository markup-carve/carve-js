// The forms a table row is written in where its bare form splits otherwise (C2-B-169).
import { separatorPipes } from './lines.ts'
import { ALL_PIPES, PIPED_CELL, TICKED_BLOCKS, TICKED_CELL } from './write-inline-flags.ts'
import { CELL_PIPE, CODE_MARK, OPEN_BRACE } from './write-tables.ts'

/** Where a fragment of a cell is written: its continuation row and its covered column, counted from the cell's own. */
export interface Place {
  row: number
  line: number
  col: number
}

/** One row as written: per line, the segment of each cell (C2-W-118), and the row attribute. */
export interface WrittenRow {
  lines: string[][]
  attribute: string
  covered?: (Place & { part: string })[]
}

/**
 * Whether a written line splits otherwise: at a pipe in a verbatim value, or as backticks pair across cells or with one
 * of the row attribute, which stands on the first line.
 */
export function splitsOtherwise({ lines, attribute }: WrittenRow): boolean {
  return lines.some((cells, at) => {
    if (!cells.some((cell) => cell.includes(CODE_MARK) || cell.includes(CELL_PIPE))) return false
    const line = CELL_PIPE + cells.join(CELL_PIPE) + CELL_PIPE
    const behind = at === 0 && attribute.includes(CODE_MARK) ? attribute : ''
    const pipes = separatorPipes(line + behind, 0, line.length + behind.length).filter((pipe) => pipe < line.length)
    let boundary = 0
    return pipes.length !== cells.length + 1 || pipes.some((pipe, column) => {
      const moved = pipe !== boundary
      boundary += (cells[column]?.length ?? 0) + 1
      return moved
    })
  })
}

/** The forms that escape the titles, the values or the pipes of all cells, from the least to the most, where `bare` splits otherwise. */
export function rowForms(bare: WrittenRow): number[] {
  const parts = [...bare.lines.flat(), ...(bare.covered ?? []).map(({ part }) => part)]
  // `TICKED_CELL` alone changes link and image targets only, so any other row would be written as before.
  const titled = parts.some((part) => part.includes(']('))
  const valued = parts.some((part) => part.includes(OPEN_BRACE) && part.includes(CODE_MARK))
  const piped = titled || valued || parts.some((part) => part.includes(CELL_PIPE))
  const forms = (ticks: number): number[] => [ticks | PIPED_CELL, ticks | ALL_PIPES]
  return [...titled ? [TICKED_CELL] : [], ...piped ? forms(TICKED_CELL) : [],
    ...valued ? [TICKED_CELL | TICKED_BLOCKS, ...forms(TICKED_CELL | TICKED_BLOCKS)] : []]
}

/** The pipe forms in which each backtick of a title or value is chosen on its own (`partedRow`). */
export const PIPE_FORMS: readonly number[] = [0, PIPED_CELL, ALL_PIPES]

/** Whether a title or value of a cell may hold a backtick. */
export function holdsQuotedTick({ lines }: WrittenRow): boolean {
  return lines.some((cells) => cells.some((cell) => cell.includes(CODE_MARK) && (cell.includes('](') || cell.includes(OPEN_BRACE))))
}
