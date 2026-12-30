import type { BlockParts } from './write-attributes.ts'

/** Shared inline writer flags and source character codes. */
export const IN_CELL = 1
export { ESCAPE_CODE as BACKSLASH, PIPE_CODE as PIPE } from './write-tables.ts'
export const SPACE = 32
export const TAB = 9
/** C2-W-080: a hard break is the bare line ending. */
export const BARE_BREAKS = 8
/** C2-B-169: a cell of a row that a pipe in a verbatim value would split: each pipe outside a backtick pair of its value is escaped. */
export const PIPED_CELL = 512
/** As `PIPED_CELL`, for a row whose backticks pair across values: every pipe of a verbatim value is escaped. */
export const ALL_PIPES = 1024
/** C2-W-117: inside a form of a cell that no row crosses, where a hard break has no spelling. */
export const HELD_BREAKS = 2048
/** C2-A-068: the class `hardbreaks` of a div makes each line end a hard break, so one behind a line comment needs no backslash. */
export const CLASS_BREAKS = 4096
/** C2-B-169: a cell of a row whose quoted titles pair a backtick across a cell pipe; each such backtick is escaped. */
export const TICKED_CELL = 256
/** As `TICKED_CELL`, for the values of the attribute blocks in the cells. */
export const TICKED_BLOCKS = 8192
/** As `TICKED_CELL`, for the values of the row attribute. */
export const TICKED_ROW = 16384

/** How the attribute block of an inline node is written: in a cell, its pipes and the asked backticks are escaped. */
export function cellBlockParts(flags: number): BlockParts | undefined {
  return (flags & IN_CELL) === 0 ? undefined : { pipes: true, ticks: (flags & TICKED_BLOCKS) !== 0 }
}
