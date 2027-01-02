// Tables as Carve source (C2-W-061 to C2-W-068, C2-W-118): a pipe table, with the continuation
// rows the sidecar records, or a delimited table.
import {
  CODE_FENCE_CODE, CODE_FENCE_MARK, CODE_MARK, CODE_MIN, HARD_BREAK_END, HEADER_SUFFIX, SPAN_MARKS, isSpanMark,
} from './write-tables.ts'
import { brokenLines, keepsCommentRows, loseCellBreaks, textMark } from './write-cell-breaks.ts'
import { hasSplitCells } from './write-recovered-rows.ts'
import { pushAll } from './arrays.ts'
import { escapeBacktickKind } from './write-backtick-kind.ts'
import {
  childNodes, type CommentNode, type Node, type TableBodyNode, type TableCellNode, type TableColumnNode, type TableNode, type TableRowNode,
} from './ast.ts'
import { type BlockParts, braceBlock } from './write-attributes.ts'
import { IN_CELL, lineCommentText, TICKED_CELL, writeInlines } from './write-inline.ts'
import { BARE_BREAKS, PIPED_CELL, TICKED_BLOCKS, TICKED_ROW } from './write-inline-flags.ts'
import { holdsQuotedTick, PIPE_FORMS, type Place, rowForms, splitsOtherwise, type WrittenRow } from './write-row-forms.ts'
import { partedRow } from './write-row-ticks.ts'
import { pairedBackticks } from './write-cell-backticks.ts'
import { AFTER_MARK, AS_INLINES, planLeaf } from './write-plan.ts'
import {
  emit, lose, loseKey, markLosses, rollBackLosses, trimEnd, type PlanWriter, type RepairWriter, type Writer,
} from './write-state.ts'
import type { Wrap } from './layout.ts'
import type { LayoutTrace } from './ast-inline.ts'
import { longestBareRun } from './write-fences.ts'
import { displayWidth } from './width.ts'
import { percentageText } from './decimal.ts'
import { trimSpaces } from './source.ts'
import { lineEndOf } from './layout-lines.ts'
import { continuationRows, tableRows } from './layout-table.ts'
import type { BlockNode } from './tree.ts'
import { attributeBlocksEnd, continuationClosingPipe, countValue, rowClosingPipe, separatorPipes, skipSpaces } from './lines.ts'

const ALIGN_MARKS = new Map([['left', '<'], ['right', '>'], ['center', '~']])
const VALIGN_MARKS = new Map([['top', '^'], ['middle', '~'], ['bottom', 'v']])

/** A group of a table, or a comment between its groups. */
type TableEntry = TableNode['children'][number]

/** A row of a group, or a comment between its rows. */
type RowEntry = TableRowNode | CommentNode

function rowsOf(table: TableNode, type: 'table_head' | 'table_body' | 'table_foot'): TableRowNode[] {
  const rows: TableRowNode[] = []
  for (const group of table.children) {
    if (group.type === 'comment' || group.type !== type) continue
    for (const row of group.children) if (row.type === 'table_row') rows.push(row)
  }
  return rows
}

function columnEntry(column: TableColumnNode, field: 'align' | 'valign' | 'width'): string {
  if (field === 'align') return column.align ?? ''
  if (field === 'valign') return column.valign === 'baseline' ? '' : column.valign ?? ''
  const width = column.width
  return width === undefined ? '' : percentageText(width)
}

/**
 * The value of `aligns`, `valigns` or `widths`: one entry per column up to the last column that has one, or null where a
 * column before it has none, as an empty entry makes the whole list invalid (C2-B-211, C2-B-212).
 */
function columnList(table: TableNode, field: 'align' | 'valign' | 'width'): string | null {
  const entries = table.columns.map((column) => columnEntry(column, field))
  while (entries.at(-1) === '') entries.pop()
  return entries.length === 0 || entries.includes('') ? null : entries.join(',')
}

/**
 * The keys of the attribute line that the tree holds in the columns and the groups of the table. C2-W-136: a key
 * that `attrs` holds too is written from the fields, and the key in `attrs` is reported where `w` is given.
 */
function tableKeys(w: RepairWriter | null, table: TableNode, leadingKeys: readonly (readonly [string, string])[],
  header: number | undefined, plan: BodyPlan): BlockParts {
  const keys: (readonly [string, string])[] = []
  const aligns = columnList(table, 'align')
  const valigns = columnList(table, 'valign')
  // C2-W-062: `baseline` has no spelling, in a cell mark or in `valigns`.
  if (w !== null) for (const column of table.columns) if (column.valign === 'baseline') lose(w, column, 'valign')
  const widths = columnList(table, 'width')
  const footRows = rowsOf(table, 'table_foot').length
  if (aligns !== null) keys.push(['aligns', aligns])
  if (valigns !== null) keys.push(['valigns', valigns])
  if (widths !== null) keys.push(['widths', widths])
  if (header !== undefined) keys.push(['header-rows', String(header)])
  // A count in `attrs` would take a row of the body.
  if (footRows > 0 || countValue(keptValue(table, 'footer-rows') ?? null) > 0) keys.push(['footer-rows', String(footRows)])
  pushAll(keys, plan.keys)
  const skipKeys: string[] = []
  table.attrs?.keyValues?.forEach(([key], index) => {
    const made = leadingKeys.some((pair) => pair[0] === key) || keys.some((pair) => pair[0] === key)
    if (!made && !(plan.loseKept && BODY_KEYS.includes(key))) return
    skipKeys.push(key)
    if (w !== null) loseKey(w, table, index, key)
  })
  return { keys: leadingKeys, keysAfterAttrs: keys, skipKeys }
}

function isHeaderRow(row: RowEntry): boolean {
  return row.type === 'table_row' && row.children.some((cell) => cell.header) &&
    row.children.every((cell) => cell.header || cell.span !== undefined)
}

/** C2-W-136: the rows of header cells that lead `body`. */
function leadingHeaderRows(body: TableBodyNode): number {
  const rows = body.children.filter((row) => row.type === 'table_row')
  let count = 0
  while (count < rows.length && isHeaderRow(rows[count]!)) count++
  return count
}

function bodiesOf(table: TableNode): TableBodyNode[] {
  return table.children.filter((group): group is TableBodyNode => group.type === 'table_body')
}

/** C2-W-136: whether the bodies of `table` need `body-rows`: more than one, an empty one, header rows or row headers. */
function partitioned(bodies: readonly TableBodyNode[]): boolean {
  return bodies.length > 1 || bodies.some((body) => !body.children.some((row) => row.type === 'table_row') ||
    leadingHeaderRows(body) > 0 || body.rowHeadColumns !== undefined)
}

/** C2-B-178: a head row is written with header marks only; a row of span marks continues the head. */
function isHeadRow(row: TableRowNode): boolean {
  return row.children.every((cell) => cell.header || cell.span !== undefined)
}

const BODY_KEYS: readonly string[] = ['body-rows', 'body-header-rows', 'body-header-cols']

/** C2-W-136: the body keys the writer makes, whether the leading header rows of a body lose their marks, and whether
 * the body keys kept in `attrs` are dropped. */
interface BodyPlan {
  keys: (readonly [string, string])[]
  split: boolean
  loseKept: boolean
}

function keptValue(table: TableNode, key: string): string | undefined {
  return table.attrs?.keyValues?.find((pair) => pair[0] === key)?.[1]
}

/**
 * C2-W-136: where `attrs` keeps a body key, the writer makes none, unless the bodies need one: then the keys are made
 * from the fields and the kept ones are reported. A delimited table has no header marks to keep.
 */
function bodyPlan(table: TableNode, pipe: boolean): BodyPlan {
  const bodies = bodiesOf(table)
  const kept = table.attrs?.keyValues?.some(([key]) => BODY_KEYS.includes(key)) ?? false
  if (kept) {
    const unspellable = pipe
      ? bodies.length > 1 || bodies.some((body) => !body.children.some((row) => row.type === 'table_row') ||
        body.rowHeadColumns !== undefined)
      : partitioned(bodies)
    if (!unspellable) return { keys: [], split: false, loseKept: false }
  }
  return { keys: bodyKeys(table, bodies), split: partitioned(bodies), loseKept: kept }
}

/** C2-B-174, C2-B-178: whether the row as written is a head row; a span mark carries the header mark in the head only. */
function readsAsHead(row: TableRowNode, inHead: boolean, bare: boolean): boolean {
  let headers = 0
  for (const cell of row.children) {
    if (cell.span !== undefined) headers += inHead ? 1 : 0
    else if (cell.header && !bare) headers++
    else return false
  }
  return headers > 0
}

/** C2-B-178: the leading rows that read as the head as they are written, a body's bare header rows not among them. */
function writtenHeadRows(table: TableNode, plan: BodyPlan): number {
  let reads = 0
  for (const group of table.children) {
    if (group.type === 'comment') continue
    let bare = plan.split && group.type === 'table_body' ? leadingHeaderRows(group) : 0
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      if (!readsAsHead(row, group.type === 'table_head', bare-- > 0)) return reads
      reads++
    }
  }
  return reads
}

/** C2-B-187: whether the written keys hold an empty `body-rows` that no other body key gives a body beside. */
function writtenEmptyBodyRows(table: TableNode, plan: BodyPlan): boolean {
  const value = (key: string): string | undefined =>
    plan.keys.find((pair) => pair[0] === key)?.[1] ?? (plan.loseKept ? undefined : keptValue(table, key))
  const headerList = value('body-header-rows')
  const rows = value('body-rows')
  return rows !== undefined && trimSpaces(rows) === '' && (headerList === undefined || trimSpaces(headerList) === '') &&
    value('body-header-cols') === undefined
}

/**
 * C2-W-066: a pipe table takes `header-rows`, the rows of its head, wherever the rows and keys written without it give
 * another head: the leading rows of header marks (C2-B-178), ended above the foot by an empty `body-rows` (C2-B-187).
 */
function pipeHeaderRows(table: TableNode, plan: BodyPlan): number | undefined {
  const head = rowsOf(table, 'table_head').length
  const foot = rowsOf(table, 'table_foot').length
  const rows = head + rowsOf(table, 'table_body').length + foot
  let reads = writtenHeadRows(table, plan)
  if (foot > 0 && foot <= rows && writtenEmptyBodyRows(table, plan)) reads = Math.min(reads, rows - foot)
  return reads === head && !keepsHeaderCount(table) ? undefined : head
}

/** C2-W-136: whether `attrs` holds a valid `header-rows`, which would set the head (C2-B-186); the key from the groups replaces it. */
function keepsHeaderCount(table: TableNode): boolean {
  return countValue(keptValue(table, 'header-rows') ?? null) >= 0
}

function headEndsAboveFoot(table: TableNode): boolean {
  const head = rowsOf(table, 'table_head')
  const foot = rowsOf(table, 'table_foot')
  // C2-B-187: with no head too, where the count of all the rows makes every row a footer row.
  return head.every(isHeadRow) && foot[0] !== undefined && isHeaderRow(foot[0])
}

/** C2-W-136, C2-B-230: `body-rows`, and `body-header-rows` and `body-header-cols` where a body needs them. */
function bodyKeys(table: TableNode, bodies: readonly TableBodyNode[]): (readonly [string, string])[] {
  // C2-W-136, C2-B-187: an empty `body-rows` ends the head, if any, above a foot that leads with a row of header cells.
  if (bodies.length === 0) return headEndsAboveFoot(table) ? [['body-rows', '']] : []
  if (!partitioned(bodies)) return []
  const header = bodies.map(leadingHeaderRows)
  const data = bodies.map((body, at) => body.children.filter((row) => row.type === 'table_row').length - header[at]!)
  const keys: (readonly [string, string])[] = [['body-rows', data.join(',')]]
  if (header.some((count) => count > 0)) keys.push(['body-header-rows', header.join(',')])
  if (bodies.some((body) => body.rowHeadColumns !== undefined)) {
    keys.push(['body-header-cols', bodies.map((body) => (body.rowHeadColumns === undefined ? '' : String(body.rowHeadColumns))).join(',')])
  }
  return keys
}

/** The content of a cell on its lines: a line feed stands where a continuation row breaks it (C2-W-067). */
function cellContent(w: Writer, cell: TableCellNode, flags: number): string {
  const block = cell.children[0]
  if (block === undefined) return ''
  const children = childNodes(block)
  escapeBacktickKind(w, children)
  // C2-B-184: a hard-break block turns no row of a table into a break, so its cells write the backslash.
  const inCell = (flags & ~BARE_BREAKS) | IN_CELL
  const content = (w.authoredLeaves.size === 0 ? undefined : w.authoredLeaves.get(block)) ??
    planLeaf(w, children, inCell, writeInlines(w, children, inCell), AS_INLINES, AFTER_MARK)
  const spelling = cellSpelling(children, content)
  w.trialSpellings?.set(block, spelling)
  return spelling
}

/** Apply cell delimiters' escape and break rules to both planned and authored content. */
export function cellSpelling(children: readonly Node[], content: string): string {
  // C2-W-063: a cell whose content is only a span mark and that is no span takes an escape.
  // A cell holding only a hard break has no first line to break from. Write the joined form on the first pass.
  // The space in front of it stands for a soft break (C2-W-067).
  const stable = children.length === 1 && children[0]?.type === 'hard_break' ? `${content.startsWith(' ') ? ' ' : ''}\\ `
    : breakAtEnd(children, content)
  return isSpanMark(stable) ? `\\${stable}` : stable
}

/**
 * C2-I-102: a hard break that ends the cell is its backslash before the closing pad; its line ending is no line of the
 * cell, which would put a continuation row where the record has none (C2-W-067).
 */
function breakAtEnd(children: readonly Node[], content: string): string {
  if (children.at(-1)?.type !== 'hard_break') return content
  if (content.endsWith(HARD_BREAK_END)) return content.slice(0, -1) + ' '
  // A traced fragment ends at the marker, before the separator and the closing cell pad.
  return content.endsWith('\\') ? content + ' ' : content
}

/**
 * C2-W-062: the marks of the cell's own `align` and `valign`, the horizontal one first, and `?` in its place where
 * only `valign` is set. `baseline` has no mark and is reported.
 */
function cellMarks(w: RepairWriter, cell: TableCellNode): string {
  const horizontal = cell.align === undefined ? '' : ALIGN_MARKS.get(cell.align) ?? ''
  const valign = cell.valign
  const vertical = valign === undefined ? '' : VALIGN_MARKS.get(valign) ?? ''
  if (valign !== undefined && vertical === '') lose(w, cell, 'valign')
  return vertical !== '' && horizontal === '' ? `?${vertical}` : horizontal + vertical
}

function cellPrefix(w: RepairWriter, cell: TableCellNode, bare: boolean, ticks: boolean): string {
  const mark = cellMarks(w, cell)
  return (cell.header && !bare ? HEADER_SUFFIX : '') + braceBlock(cell, { mark, pipes: true, ticks })
}

/** C2-W-062, C2-W-118: the prefix, one space, the content and one space; an empty cell is its prefix and one space. */
function segment(prefix: string, content: string): string {
  return content === '' ? `${prefix} ` : `${prefix} ${content} `
}

/**
 * C2-B-184, carve#6691: the fragments of a cell stand in its content by row, then by covered column, then by line, the
 * order the reader joins them in; the list is sorted by line (C2-L-048).
 */
export function contentOrder<T extends Wrap>(wraps: readonly T[]): readonly T[] {
  if (wraps.every((wrap) => wrap.row === undefined && wrap.col === undefined)) return wraps
  return [...wraps].sort((a, b) => (a.row ?? 0) - (b.row ?? 0) || (a.col ?? 0) - (b.col ?? 0) || a.line - b.line)
}

/**
 * C2-L-006: a wrap past the continuation rows of its row or the columns of its cell, or not behind the wrap before it
 * in the order the reader joins fragments (C2-B-184), contradicts the record.
 */
function contradicts(place: Place, below: number, columns: number, previous: Place): boolean {
  if (place.line < 1 || place.line > below || place.col >= columns) return true
  return place.row === previous.row && (place.col < previous.col ||
    (place.col === previous.col && place.line <= previous.line))
}

function fragmentPlace(cell: TableCellNode, wrap: Wrap): Place | null {
  const row = wrap.row ?? 0
  if (row >= (cell.rowspan ?? 1)) return null
  return { row, line: wrap.line, col: wrap.col ?? 0 }
}

/** Index the physical rows only when a wrap points below its own row. */
class RowGrid {
  readonly writer: Writer
  readonly table: TableNode
  private readonly indices = new Map<TableRowNode, number>()
  private readonly rows: TableRowNode[] = []
  private readonly columns = new Map<TableCellNode, number>()
  private readonly groups = new Map<TableRowNode, Node>()
  private readonly depths = new Map<TableCellNode, number>()
  private readonly joins: boolean

  /** `joins`: the fragments of covered rows are written in the cell's own row. */
  constructor(writer: Writer, table: TableNode, joins = false) {
    this.writer = writer
    this.table = table
    this.joins = joins
  }

  continuationCount(row: TableRowNode, offset: number): number {
    const target = offset ? this.below(row, offset) : row
    return target ? this.writer.facts?.get(target)?.continuationLines ?? 0 : 0
  }

  /** Whether `cell` spans down to the row at `place`, so that a fragment there reads back into `cell`. */
  covers(row: TableRowNode, cell: TableCellNode, place: Place): boolean {
    if (!place.row) return true
    if (!this.columns.has(cell)) row.children.forEach((child, column) => this.columns.set(child, column))
    const start = this.columns.get(cell) ?? 0
    // The rows a fragment above has checked stay checked, so a tall cell takes one pass.
    let depth = this.depths.get(cell) ?? 0
    while (depth < place.row && this.joinsBelow(row, cell, start, depth + 1)) depth++
    this.depths.set(cell, depth)
    return depth >= place.row
  }

  /** C2-B-172: the `^` and the run of `<` behind it cover exactly the columns of `cell`, in its own group. */
  private joinsBelow(row: TableRowNode, cell: TableCellNode, start: number, offset: number): boolean {
    const below = this.below(row, offset)
    if (below === undefined || this.groups.get(below) !== this.groups.get(row)) return false
    if (below.children[start]?.span !== 'rowspan') return false
    const end = start + (cell.colspan ?? 1)
    for (let column = start + 1; column < end; column++) if (below.children[column]?.span !== 'colspan') return false
    return end === start + 1 || below.children[end]?.span !== 'colspan'
  }

  private below(row: TableRowNode, offset: number): TableRowNode | undefined {
    if (this.joins) return undefined
    if (!this.rows.length) this.index()
    const index = this.indices.get(row)
    return index === undefined ? undefined : this.rows[index + offset]
  }

  private index(): void {
    for (const group of this.table.children) {
      if (group.type === 'comment') continue
      for (const row of group.children) {
        if (row.type !== 'table_row') continue
        this.indices.set(row, this.rows.length)
        this.groups.set(row, group)
        this.rows.push(row)
      }
    }
  }
}

/** For each fragment of `cell` behind the first, in content order, the place the record gives it (C2-W-067). */
function fragmentPlaces(grid: RowGrid, row: TableRowNode, cell: TableCellNode, count: number): Place[] | null {
  const wraps = grid.writer.facts?.get(cell)?.wraps
  if (wraps === undefined || wraps.length !== count) return null
  const places: Place[] = []
  for (const wrap of contentOrder(wraps)) {
    const place = fragmentPlace(cell, wrap)
    if (!place) return null
    const previous = places.at(-1) ?? { row: 0, line: 0, col: 0 }
    if (contradicts(place, grid.continuationCount(row, place.row), cell.colspan ?? 1, previous)) return null
    if (!grid.covers(row, cell, place)) return null
    places.push(place)
  }
  return places
}

/** The line of each of the `count` fragments of `cell` in its row, or null where no record fits. */
export function fragmentLines(w: Writer, table: TableNode, row: TableRowNode, cell: TableCellNode, count: number): number[] | null {
  const places = count > 1 ? fragmentPlaces(new RowGrid(w, table, true), row, cell, count - 1) : null
  return places && [0, ...places.map((place) => place.line)]
}

/** The places of the parts of `cell` behind the first that the record keeps, or null where it does not fit. */
function recordedPlaces(grid: RowGrid, row: TableRowNode, cell: TableCellNode, parts: readonly string[]): Place[] | null {
  const places = fragmentPlaces(grid, row, cell, parts.length - 1)
  if (places !== null || !keepsCommentRows(grid.writer, cell, parts, grid.continuationCount(row, 0))) return places
  return parts.slice(1).map((_, at) => ({ row: 0, line: at + 1, col: 0 }))
}

/** One cell as written: its prefix, the parts of its content, and the place of each part behind the first. */
interface WrittenCell {
  prefix: string
  parts: string[]
  places: Place[]
}

/** C2-L-021: an offset-zero wrap has no joining space or empty span in the fragment trace. */
function authoredParts(w: Writer, cell: TableCellNode, flags: number, split: boolean): string[] {
  const parts = cellContent(w, cell, flags).split('\n')
  const block = cell.children[0]
  if (!split || !block || !w.authoredLeaves.has(block)) return parts
  const wraps = w.facts?.get(cell)?.wraps
  if (wraps?.length === parts.length && contentOrder(wraps)[0]?.offset === 0) {
    parts.unshift('')
    w.trialSpellings?.set(block, parts.join('\n'))
  }
  return parts
}

/** C2-W-136: `bare` writes a header cell of a body header row without its mark, which the key makes a header cell. */
function writtenCell(grid: RowGrid, row: TableRowNode, cell: TableCellNode, flags: number, head: boolean, bare: boolean,
  split: boolean): WrittenCell {
  const w = grid.writer
  const spanned = cell.span
  const span = spanned === undefined ? undefined : SPAN_MARKS[spanned]
  // C2-W-063, C2-B-174: in the head the mark carries the header mark, so that a row of marks stays a head row.
  if (span !== undefined) return { prefix: head ? HEADER_SUFFIX : '', parts: [span], places: [] }
  const parts = authoredParts(w, cell, flags, split)
  const placed = placedParts(grid, row, cell, parts)
  return { prefix: cellPrefix(w, cell, bare, (flags & TICKED_BLOCKS) !== 0), parts: placed.parts, places: placed.places }
}

/** The lines that `parts`, the content of `cell`, take, and their places. */
function placedParts(grid: RowGrid, row: TableRowNode, cell: TableCellNode, parts: string[]): Omit<WrittenCell, 'prefix'> {
  const w = grid.writer
  const wraps = w.facts?.get(cell)?.wraps
  // One part without a record takes one line, as most cells do.
  if (parts.length === 1 && wraps === undefined) {
    loseCellBreaks(w, cell, null)
    return { parts: [textMark(parts[0]!)], places: [] }
  }
  const recorded = recordedPlaces(grid, row, cell, parts)
  loseCellBreaks(w, cell, recorded === null ? null : w)
  if (recorded !== null) {
    // C2-W-063, C2-B-184: span marks are read from the row line, so a first line that is only a mark takes the escape.
    if (parts.length > 1 && isSpanMark(parts[0])) parts[0] = `\\${parts[0]}`
    return { parts, places: recorded }
  }
  // C2-L-035: without a record that fits, a row breaks only behind a hard break. C2-L-021: a fragment that starts an
  // empty cell came without a joining space, so it is joined without one.
  const lines = brokenLines((wraps?.length ?? 0) === parts.length - 1 && parts[0] === '' ? parts.slice(1) : parts)
  return { parts: lines, places: lines.slice(1).map((_, at) => ({ row: 0, line: at + 1, col: 0 })) }
}

function rowLines(w: Pick<Writer, 'facts'>, row: TableRowNode, cells: readonly WrittenCell[], ticks: boolean): WrittenRow {
  let below = w.facts?.get(row)?.continuationLines ?? 0
  for (const cell of cells) for (const place of cell.places) if (!place.row) below = Math.max(below, place.line)
  const first = new Array<string>(cells.length).fill(' ')
  const lines = [first]
  for (let line = 1; line <= below; line++) lines.push(new Array<string>(cells.length).fill(' '))
  const result: WrittenRow = { lines, attribute: braceBlock(row, { ticks }) }
  cells.forEach((cell, column) => {
    first[column] = segment(cell.prefix, cell.parts[0] ?? '')
    // C2-W-067: the covered columns of a wide cell are the span cells written behind it.
    cell.places.forEach((place, at) => {
      const part = segment('', cell.parts[at + 1] ?? '')
      const col = column + place.col
      if (place.row === 0) lines[place.line]?.splice(col, 1, part)
      else (result.covered ??= []).push({ ...place, col, part })
    })
  })
  return result
}

function writtenRow(grid: RowGrid, row: TableRowNode, flags: number, head: boolean, bare = false): WrittenRow {
  const w = grid.writer
  const split = hasSplitCells(w, row)
  const mark = markLosses(w)
  const write = (form: number): WrittenRow => {
    rollBackLosses(w, mark)
    const cells = row.children.map((cell) => writtenCell(grid, row, cell, flags | form, head, bare, split))
    return rowLines(w, row, cells, (form & TICKED_ROW) !== 0)
  }
  // The direct experiment always protects title backticks before writing the first cell, and tests no row.
  if (w.directSpelling) return write(TICKED_CELL | PIPED_CELL)
  const bareRow = write(0)
  if (!splitsOtherwise(bareRow)) return bareRow
  const forms = rowForms(bareRow)
  for (const form of forms) {
    const result = write(form)
    if (!splitsOtherwise(result)) return result
  }
  // A source trial compares the cells with their recorded spelling, which a choice in the written row would leave.
  const parted = w.trialSpellings === null ? tickedRow(grid, row, bareRow, write) : null
  return parted ?? (forms.length === 0 ? bareRow : write(TICKED_CELL | PIPED_CELL))
}

const TICK_CHOICES = [{ apart: false, partly: false }, { apart: true, partly: false }, { apart: false, partly: true }]

/** C2-B-169: the row with each backtick of its titles and values escaped only where it would pair across cells, or null. */
function tickedRow(grid: RowGrid, row: TableRowNode, bareRow: WrittenRow, write: (form: number) => WrittenRow): WrittenRow | null {
  const w = grid.writer
  const quoted = holdsQuotedTick(bareRow)
  // Of the row attribute alone, an escape parts only a run of two or more.
  if (!quoted && !bareRow.attribute.includes(CODE_MARK + CODE_MARK)) return null
  // The repair escapes the text of a cell first; until then a pair that such text can open is left to it.
  const fixed = pairedBackticks(w, row, (cell, count) => fragmentLines(w, grid.table, row, cell, count))
    .every(([, , by]) => by === 'held')
  if (!quoted && !fixed) return null
  for (const form of PIPE_FORMS) {
    const bare = form === 0 ? bareRow : write(form)
    const ticked = write(form | TICKED_CELL | TICKED_BLOCKS | TICKED_ROW)
    let isParted = false
    for (const choice of TICK_CHOICES) {
      const result = partedRow(bare, ticked, { ...choice, fixed })
      if (result !== null && !splitsOtherwise(result)) return result
      isParted ||= result !== null
    }
    // An escaped pipe parts no backticks.
    if (!isParted) return null
  }
  return null
}

/** C2-W-118: pads the segments of each column to its widest. */
function alignColumns(rows: readonly WrittenRow[]): void {
  const widths: number[] = []
  for (const row of rows) {
    for (const line of row.lines) line.forEach((part, column) => (widths[column] = Math.max(widths[column] ?? 0, displayWidth(part))))
  }
  for (const row of rows) {
    for (const line of row.lines) line.forEach((part, column) => (line[column] = part + ' '.repeat(widths[column]! - displayWidth(part))))
  }
}

/** C2-W-068, C2-W-118: replace only the segments between separators. Keep the row's
 * original container prefix, trailing attributes and placement among comments. */
export class RecoveredTables {
  private readonly source: string
  private readonly rows = new Map<number, { prefix: string, cells: string[], tail: string }>()

  private readonly terminalBreaks = new Set<number>()

  constructor(source: string, trace: LayoutTrace) {
    this.source = source
    for (const [node, block] of trace.blocks) {
      if (node.type !== 'table_cell') continue
      const paragraph = node.children[0]
      if (paragraph?.type !== 'cell_paragraph' || paragraph.children.at(-1)?.type !== 'hard_break') continue
      const end = block.spans?.at(-1)
      if (end !== undefined) this.terminalBreaks.add(end)
    }
  }

  add(block: BlockNode, align: boolean): void {
    const table = tableRows(block)
    const lines: string[][] = []
    for (const [at, row] of table.rows.entries()) {
      const startAt = lines.length
      this.row(row.start, lines)
      const continuations = continuationRows(this.source, table, at)
      for (const [index, start] of continuations.entries()) if (index % 2 === 0) this.row(start, lines)
      // Continuations can add cells to their logical row or omit trailing empty fragments.
      if (lines.length > startAt + 1) this.completeRow(lines.slice(startAt))
    }
    if (align) alignColumns([{ lines, attribute: '' }])
  }

  private completeRow(lines: string[][]): void {
    let width = 0
    for (const line of lines) width = Math.max(width, line.length)
    for (const line of lines) while (line.length < width) line.push(segment('', ''))
  }

  private row(marker: number, lines: string[][]): void {
    const source = this.source
    if (source[marker] !== '|' && source[marker] !== '+') return
    const end = lineEndOf(source, marker)
    const cells: string[] = []
    let from = marker + 1
    const continued = source[marker] === '+'
    const closing = continued ? continuationClosingPipe(source, marker, end) : rowClosingPipe(source, marker, end)
    if (closing < 0) return
    for (const pipe of separatorPipes(source, from, closing + 1)) {
      cells.push(this.segment(from, pipe, continued))
      from = pipe + 1
    }
    if (cells.length === 0) return
    const start = source.lastIndexOf('\n', marker) + 1
    this.rows.set(start, { prefix: source.slice(start, marker + 1), cells, tail: source.slice(from, end) })
    lines.push(cells)
  }

  /** C2-B-171: the glued header mark and brace blocks precede the cell's padding. */
  private segment(from: number, end: number, continued: boolean): string {
    const source = this.source
    let at = from
    if (!continued) {
      if (source[at] === '=' && (at + 1 === end || /[ \t{<>?~]/.test(source.charAt(at + 1)))) at++
      at = attributeBlocksEnd(source, at, end, true)
    }
    const start = skipSpaces(source, at, end)
    const text = trimEnd(source.slice(start, end))
    return segment(source.slice(from, at), this.terminalBreaks.has(start + text.length) ? text + ' ' : text)
  }

  aligned(): string {
    let at = 0
    return this.source.split('\n').map(line => {
      const row = this.rows.get(at)
      at += line.length + 1
      return row ? row.prefix + row.cells.join('|') + '|' + row.tail : line
    }).join('\n')
  }
}

function emitRow(w: PlanWriter, prefix: string, row: WrittenRow): void {
  row.lines.forEach((line, at) => {
    // C2-W-061, C2-B-175: a row is a pipe, its cells and a closing pipe; `+` leads a continuation row.
    const body = `${at === 0 ? '|' : '+'}${line.join('|')}|`
    emit(w, prefix, at === 0 ? body + row.attribute : body)
  })
}

function lineComment(w: PlanWriter & RepairWriter, node: CommentNode, prefix: string): void {
  emit(w, prefix, lineCommentText(w, node, node.value))
}

/** The written rows of `table` and the comments between them, in source order (C2-A-086). */
function tableEntries(grid: RowGrid, flags: number, split: boolean): (WrittenRow | CommentNode)[] {
  const table = grid.table
  const entries: (WrittenRow | CommentNode)[] = []
  for (const group of table.children) {
    if (group.type === 'comment') entries.push(group)
    else {
      const head = group.type === 'table_head'
      let bare = split && group.type === 'table_body' ? leadingHeaderRows(group) : 0
      for (const row of group.children) entries.push(row.type === 'table_row' ? writtenRow(grid, row, flags, head, bare-- > 0) : row)
    }
  }
  return entries
}

function writtenRows(entries: readonly (WrittenRow | CommentNode)[]): WrittenRow[] {
  return entries.filter((entry): entry is WrittenRow => 'lines' in entry)
}

/**
 * C2-L-020: a row span names the continuation of the covered row, independent of comments and groups.
 * Returns whether each line that takes one still splits at its own pipes (C2-B-169).
 */
function placeCoveredRows(rows: readonly WrittenRow[]): boolean {
  const targets = new Set<string[]>()
  for (const [at, row] of rows.entries()) {
    for (const { row: offset, line, col, part } of row.covered ?? []) {
      const target = rows[at + offset]?.lines[line]
      if (target?.[col] !== ' ') continue
      target[col] = part
      targets.add(target)
    }
  }
  return !splitsOtherwise({ lines: [...targets], attribute: '' })
}

/** The entries of `table`, each fragment of a covered row below that row, or in the cell's own where that splits a row otherwise. */
function placedEntries(w: Writer, table: TableNode, flags: number, split: boolean): (WrittenRow | CommentNode)[] {
  const mark = markLosses(w)
  const entries = tableEntries(new RowGrid(w, table), flags, split)
  if (placeCoveredRows(writtenRows(entries)) || w.trialSpellings !== null) return entries
  rollBackLosses(w, mark)
  return tableEntries(new RowGrid(w, table, true), flags, split)
}

function pipeTable(w: Writer, table: TableNode, prefix: string, flags: number): void {
  const plan = bodyPlan(table, true)
  const block = braceBlock(table, tableKeys(w, table, [], pipeHeaderRows(table, plan), plan))
  if (w.prewrittenAttributes === table) w.prewrittenAttributes = null
  else if (block !== '') emit(w, prefix, block)
  const entries = placedEntries(w, table, flags, plan.split)
  const rows = writtenRows(entries)
  // C2-A-086: a comment that ends the last group stands before a continuation row; an empty one adds nothing (C2-B-184).
  const closing = endsWithGroupComment(table)
  const last = rows[rows.length - 1]
  if (closing && last !== undefined) dropBlankTail(last)
  if (w.alignTables) alignColumns(rows)
  for (const entry of entries) {
    if ('lines' in entry) emitRow(w, prefix, entry)
    else lineComment(w, entry, prefix)
  }
  if (closing) emit(w, prefix, '+ |')
}

/** Trap: the recorded empty continuation row that followed the comment is the one written after it. */
function dropBlankTail(row: WrittenRow): void {
  while (row.lines.length > 1 && row.lines.at(-1)?.every((part) => part.trim() === '') === true) row.lines.pop()
}

function endsWithGroupComment(table: TableNode): boolean {
  const last = table.children[table.children.length - 1]
  return last !== undefined && last.type !== 'comment' && last.children[last.children.length - 1]?.type === 'comment'
}

/** Whether `cell` holds what a cell of a delimited table can: plain text and nothing else (C2-B-180). */
function isPlainCell(cell: TableCellNode, header: boolean): boolean {
  if (cell.header !== header || cell.span !== undefined || cell.align !== undefined || cell.valign !== undefined) return false
  if (cell.attrs !== undefined || cell.lang !== undefined) return false
  const blocks = cell.children
  const block = blocks[0]
  if (blocks.length !== 1 || block?.type !== 'cell_paragraph') return false
  const content = block.children
  const first = content[0]
  return content.length === 0 || (content.length === 1 && first?.type === 'text' && first.attrs === undefined)
}

function isPlainRow(row: RowEntry, header: boolean): boolean {
  return row.type === 'table_row' && row.attrs === undefined && row.children.every((cell) => isPlainCell(cell, header))
}

/** C2-L-006: whether a delimited table can hold `table`. */
function fitsDelimited(table: TableNode): boolean {
  return fitsPartition(table.children)
}

/**
 * Whether a delimited table gives the groups `groups` (C2-B-209, C2-A-088): a head first, bodies, then a foot, each
 * with plain cells, which `header-rows`, `body-rows`, `body-header-rows` and `footer-rows` partition (C2-B-221,
 * C2-B-230). The head and the leading header rows of a body hold header cells, every other row data cells.
 */
function fitsPartition(groups: readonly TableEntry[]): boolean {
  let at = 0
  if (groups[at]?.type === 'table_head') at++
  while (groups[at]?.type === 'table_body') at++
  if (groups[at]?.type === 'table_foot') at++
  return at === groups.length && groups.every((group) => group.type !== 'comment' && group.attrs === undefined &&
    (group.type === 'table_body' ? isPlainBody(group) : group.children.every((row) => isPlainRow(row, group.type === 'table_head'))))
}

function isPlainBody(body: TableBodyNode): boolean {
  const header = leadingHeaderRows(body)
  return body.children.every((row, at) => isPlainRow(row, at < header))
}

/** The value of the first node of the first block of `cell`, where that node has one. */
function firstValue(cell: TableCellNode): string | undefined {
  const block = cell.children[0]
  const first = block === undefined ? undefined : childNodes(block)[0]
  return first !== undefined && 'value' in first ? first.value : undefined
}

function isBlankCode(code: number): boolean {
  return code === 32 || code === 9
}

/**
 * Whether the text of `cell` has no spelling in a pipe cell: a line break (C2-W-005), or a space or a tab at either
 * end, which is padding of a pipe cell (C2-B-171).
 */
function cellNeedsDelimited(cell: TableCellNode): boolean {
  const value = firstValue(cell)
  if (value === undefined || value === '') return false
  return value.includes('\n') || isBlankCode(value.charCodeAt(0)) || isBlankCode(value.charCodeAt(value.length - 1))
}

function needsDelimited(table: TableNode): boolean {
  return table.children.some((group) => group.type !== 'comment' && group.children.some(
    (row) => row.type === 'table_row' && row.children.some(cellNeedsDelimited),
  ))
}

/**
 * C2-W-066, C2-L-057: the `header-rows` of a delimited table: the number of its head rows where that is not exactly
 * the first row, or where the sidecar records the count.
 */
function headerRows(w: Pick<Writer, 'facts'> | null, table: TableNode): number | undefined {
  const head = rowsOf(table, 'table_head').length
  // With no rows there is no first row, and the default of the form holds.
  const first = rowsOf(table, 'table_body').length + rowsOf(table, 'table_foot').length + head === 0 ? 0 : 1
  if (head !== first || (head > 0 && keepsHeaderCount(table))) return head
  return w?.facts?.get(table)?.headerRows === head ? head : undefined
}

/** C2-W-066: the form of the table, `pipe`, `csv` or `tsv`. */
export function tableFormat(w: Pick<Writer, 'facts'>, table: TableNode): string {
  const recorded = w.facts?.get(table)?.sourceFormat
  const rows = rowsOf(table, 'table_head').length + rowsOf(table, 'table_body').length + rowsOf(table, 'table_foot').length
  // C2-L-036: a pipe table needs a row, so a table with none is delimited even where that form loses some of it.
  if (rows > 0 && !fitsDelimited(table)) return 'pipe'
  if (recorded === 'csv' || recorded === 'tsv') return recorded
  return rows === 0 || needsDelimited(table) ? 'csv' : 'pipe'
}

/** C2-W-066: a cell that holds the separator, a double quote or a line break stands in double quotes. */
function delimitedCell(cell: TableCellNode, separator: string): string {
  const value = firstValue(cell) ?? ''
  if (!value.includes(separator) && !value.includes('"') && !value.includes('\n')) return value
  return `"${value.replaceAll('"', '""')}"`
}

function delimitedRow(row: TableRowNode, separator: string): string {
  return row.children.map((cell) => delimitedCell(cell, separator)).join(separator)
}

function delimitedBody(table: TableNode, separator: string): string[] {
  const body: string[] = []
  let last: TableRowNode | undefined
  for (const group of table.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type !== 'table_row') continue
      body.push(delimitedRow(row, separator))
      last = row
    }
  }
  // C2-B-226, C2-W-005: an empty last line is dropped, so a last row of one empty cell takes the quoted spelling,
  // whichever group holds it.
  if (body[body.length - 1] === '' && last?.children.length === 1) body[body.length - 1] = '""'
  return body
}

/** C2-L-036: what the delimited form of a table without rows cannot hold: a head, a foot, a comment, a body's attributes. */
function loseEmptyGroups(w: RepairWriter, table: TableNode): void {
  for (const group of table.children) {
    if (group.type !== 'table_body') lose(w, group, null)
    else {
      if (group.attrs !== undefined) lose(w, group, 'attrs')
      for (const entry of group.children) lose(w, entry, null)
    }
  }
}

function delimitedTable(w: Writer, table: TableNode, prefix: string, format: string): void {
  w.delimitedTables.add(table)
  const separator = format === 'tsv' ? '\t' : ','
  if (table.children.every((group) => group.type === 'comment' || group.children.every((row) => row.type !== 'table_row'))) {
    loseEmptyGroups(w, table)
  }
  const block = braceBlock(table, tableKeys(w, table, [['table', '']], headerRows(w, table), bodyPlan(table, false)))
  if (w.prewrittenAttributes === table) w.prewrittenAttributes = null
  else emit(w, prefix, block)
  const body = delimitedBody(table, separator)
  const lines = body.join('\n').split('\n')
  const run = CODE_FENCE_MARK.repeat(Math.max(CODE_MIN, longestBareRun(lines, CODE_FENCE_CODE) + 1))
  emit(w, prefix, run + format)
  if (body.length > 0) for (const line of lines) emit(w, prefix, line)
  emit(w, prefix, run)
}

export function writeTable(w: Writer, table: TableNode, prefix: string, flags: number): void {
  const format = tableFormat(w, table)
  if (format === 'pipe') pipeTable(w, table, prefix, flags)
  else delimitedTable(w, table, prefix, format)
}

/** C2-W-122: the same table attribute line before an intervening comment as before the table itself. */
export function tableAttribute(w: Pick<Writer, 'facts'>, table: TableNode): string {
  const format = tableFormat(w, table)
  if (format === 'pipe') {
    const plan = bodyPlan(table, true)
    return braceBlock(table, tableKeys(null, table, [], pipeHeaderRows(table, plan), plan))
  }
  return braceBlock(table, tableKeys(null, table, [['table', '']], headerRows(w, table), bodyPlan(table, false)))
}
