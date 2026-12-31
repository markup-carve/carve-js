// C2-W-117: the reports of cells that a code span joins. A backslash does not keep a backtick from closing a span, so an
// escape put into a written source (write-stray-code.ts) can close one that starts in the cell before it.
import { type DocumentNode, forEachSlot, type Node, type TableCellNode, type TableNode, type TableRowNode } from './ast.ts'
import { treeKey } from './ast-json.ts'
import { type Diagnostic, placeAt } from './diagnostics.ts'
import { contentCells, contentPlaces } from './write-form-tables.ts'
import { lostColumnMarks, type RowLayout, rowLayouts } from './write-spans.ts'
import { lossOf } from './write-state.ts'
import { SPAN_MARKS } from './write-tables.ts'

export interface PlacedRow {
  readonly row: TableRowNode
  readonly path: string
  readonly table: TableNode
  readonly tablePath: string
}

/** The table rows that the source of `document` holds, with their paths in document order. An include is one line of it. */
export function rowsOf(document: DocumentNode): PlacedRow[] {
  const rows: PlacedRow[] = []
  const visit = (parent: Node, path: string, table: TableNode | undefined, tablePath: string): void => {
    if (parent.type === 'include') return
    forEachSlot(parent, (children, step, single) => {
      children.forEach((node, at) => {
        const place = `${path}/${step}${single ? '' : `/${at}`}`
        if (node.type === 'table_row' && table !== undefined) rows.push({ row: node, path: place, table, tablePath })
        if (node.type === 'table') visit(node, place, node, place)
        else visit(node, place, table, tablePath)
      })
    }, undefined, document.extensions)
  }
  visit(document, '', undefined, '')
  return rows
}

type Clean = (text: string) => string

/** Whether `cell` is the mark of a row span, also where it joins nothing and reads as its text. */
function isRowMark({ span, children }: TableCellNode): boolean {
  if (span !== undefined) return span === 'rowspan'
  const [only, ...others] = children[0]?.type === 'cell_paragraph' ? children[0].children : []
  return only?.type === 'text' && only.value === SPAN_MARKS.rowspan && others.length === 0
}

/** The keys of the cells of `row` without their row spans: a cell that moves off the column of its `^` is still the same one. */
const keysOf = (row: TableRowNode, clean: Clean): string[] => row.children.map((cell) => {
  if (isRowMark(cell)) return SPAN_MARKS.rowspan
  const copy = { ...cell }
  Reflect.deleteProperty(copy, 'rowspan')
  return clean(treeKey(copy))
})

/** The indexes of the cells `wanted` that one cell of `read` took in. Undefined where more than one cell did. */
function takenCells(wanted: readonly string[], read: readonly string[]): number[] | undefined {
  const count = wanted.length - read.length
  const first = read.findIndex((key, at) => key !== wanted[at])
  if (first < 0 || read.slice(first + 1).some((key, at) => key !== wanted[first + 1 + count + at])) return undefined
  return Array.from({ length: count }, (_, at) => first + 1 + at)
}

/** The `count` of the nodes `placed` that a source holds. A report in `known` can name a node that still stands in it. */
function standing<Placed extends { path?: string }>(placed: readonly Placed[], count: number,
  known: ReadonlySet<string | undefined>): readonly Placed[] | undefined {
  const held = placed.length === count ? placed : placed.filter(({ path }) => !known.has(path))
  return held.length === count ? held : undefined
}

export function lossAt(node: Node, field: string | null, pointer: string): Diagnostic {
  const loss = lossOf(node, field)
  placeAt(loss, node, { pointer, ordinal: 0, file: undefined, includedBy: [] }, field === null ? '' : `/${field}`)
  return loss
}

/** The layouts of the rows of the tree by the paths of the rows. */
export class Layouts {
  private readonly rows = new Map<string, RowLayout>()
  private readonly tables = new Set<string>()

  of({ path, table, tablePath }: PlacedRow): RowLayout | undefined {
    if (!this.tables.has(tablePath)) {
      this.tables.add(tablePath)
      for (const layout of rowLayouts(table)) this.rows.set(`${tablePath}/children/${layout.group}/children/${layout.row}`, layout)
    }
    return this.rows.get(path)
  }
}

/** The places in the row `read` of a source of the content cells of the tree's row, whose own places are `own`. */
function placesIn(read: TableRowNode, own: readonly number[], layout: RowLayout | undefined): number[] {
  return layout?.cells.length === read.children.length ? own.flatMap((at) => layout.places[at] ?? []) : contentPlaces(read)
}

/** The report of the cell at `at` in a row, or of its `field`. */
export function cellLoss({ row, path }: PlacedRow, at: number, field: string | null): Diagnostic[] {
  const cell = row.children[at]
  return cell === undefined ? [] : [lossAt(cell, field, `${path}/children/${at}`)]
}

/** Whether the rows `others` of a source hold as many cells as `rows`, and no mark of a span that joins nothing. */
function hasSameCells(rows: readonly PlacedRow[], others: readonly PlacedRow[]): boolean {
  return rows.length === others.length && rows.every(({ row }, at) => {
    const cells = contentCells(others[at]?.row ?? row)
    return contentCells(row).length === cells.length && !cells.some(isRowMark)
  })
}

/** Whether a report names a node around `path`: it counts for what is below it. */
export function isCovered(path: string, known: ReadonlySet<string | undefined>): boolean {
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) if (known.has(path.slice(0, end))) return true
  return false
}

/**
 * The reports of the column spans whose marks are among the cells `taken` of the written row: each at its mark, or at the
 * count of a cell whose marks the tree does not hold. The report of a whole cell counts for its span.
 */
function columnSpanLosses(placed: PlacedRow, { columnSpans, places }: RowLayout, taken: ReadonlySet<number>): Diagnostic[] {
  return columnSpans.flatMap(({ at, marks }) => {
    const place = places[at]
    if (place === undefined || taken.has(place)) return []
    return marks.flatMap((mark, step) => {
      if (!taken.has(place + 1 + step)) return []
      return mark === undefined ? cellLoss(placed, at, 'colspan') : cellLoss(placed, mark, 'span')
    })
  })
}

/** The reports of a row that reads as `now` in place of `was`. None where the join does not show. */
function rowLosses(placed: PlacedRow | undefined, was: PlacedRow, now: PlacedRow, known: ReadonlySet<string | undefined>,
  clean: Clean, layouts: Layouts): Diagnostic[] {
  if (placed === undefined || isCovered(placed.path, known)) return []
  const own = contentPlaces(placed.row)
  const layout = layouts.of(placed)
  const written = placesIn(was.row, own, layout)
  const cells = standing(own.flatMap((at) => cellLoss(placed, at, null)), written.length, known)
  const taken = takenCells(keysOf(was.row, clean), keysOf(now.row, clean))
  if (taken === undefined || cells === undefined) return []
  const { table, tablePath } = placed
  const isKept = was.table.columns.length === now.table.columns.length
  const columns = isKept ? [] : [lossAt(table, 'columns', tablePath)]
  const spans = layout?.cells.length === was.row.children.length ? columnSpanLosses(placed, layout, new Set(taken)) : []
  return [...columns, ...taken.flatMap((at) => cells[written.indexOf(at)] ?? []), ...spans]
}

/** The place in `now` of each cell of `was`, undefined for one that another cell took in. */
function placesAfter(was: TableRowNode, now: TableRowNode, clean: Clean): (number | undefined)[] {
  const taken = new Set(now.children.length < was.children.length ? takenCells(keysOf(was, clean), keysOf(now, clean)) : [])
  let next = 0
  return was.children.map((_, at) => taken.has(at) ? undefined : next++)
}

/** The rows of a source before and after its cells were joined, with those of the tree. */
interface ReadRows {
  readonly before: readonly PlacedRow[]
  readonly after: readonly PlacedRow[]
  readonly placedAt: (at: number) => PlacedRow | undefined
}

/**
 * The reports of the row spans that the tree has in the row `index` and a join cut short: each at its mark, or at the
 * count of a cell whose marks the tree does not hold.
 */
function spanLosses({ before, after, placedAt }: ReadRows, index: number, known: ReadonlySet<string | undefined>,
  clean: Clean, layouts: Layouts): Diagnostic[] {
  const placed = placedAt(index)
  const was = before[index]?.row
  const now = after[index]?.row
  const layout = placed === undefined ? undefined : layouts.of(placed)
  if (placed === undefined || was === undefined || now === undefined || layout === undefined || layout.rowSpans.length === 0) return []
  const own = contentPlaces(placed.row)
  const written = placesIn(was, own, layout)
  const held = standing(own.map((at) => ({ at, path: `${placed.path}/children/${at}` })), written.length, known) ?? []
  const writtenAt = new Map(held.map(({ at }, cell) => [at, written[cell]]))
  const places = placesAfter(was, now, clean)
  return layout.rowSpans.flatMap(({ at, marks }) => {
    const from = writtenAt.get(at)
    if (from === undefined) return []
    const place = places[from]
    const kept = place === undefined ? 1 : now.children[place]?.rowspan ?? 1
    return marks.slice(kept - 1).flatMap((mark, step) => {
      const below = placedAt(index + kept + step)
      if (mark !== undefined) return below === undefined ? [] : cellLoss(below, mark, 'span')
      return place === undefined ? [] : cellLoss(placed, at, 'rowspan')
    })
  })
}

/** The place of the report of a column span: its row and its cell. */
const SPAN_PLACE = /^(.+)\/children\/(\d+)\/(?:colspan|span)$/u

/** The cells of the tree's row whose column span stands in `read`: each mark there, and each cell with all of its marks. */
function standingSpans(layout: RowLayout, read: TableRowNode): ReadonlySet<number | undefined> {
  const standing = new Set(layout.columnSpans.flatMap(({ at, marks }) => [at, ...marks]))
  for (const { at, place } of lostColumnMarks(layout, read)) {
    standing.delete(at)
    standing.delete(place)
  }
  // C2-W-145: the marks that a count past the limit is written with do not give it.
  for (const { at, marks } of layout.columnSpans) {
    if ((layout.cells[layout.places[at] ?? -1]?.colspan ?? 1) > marks.length + 1) standing.delete(at)
  }
  return standing
}

/** The `reports` without those of column spans that stand in `read`: an escape can give a row back the marks it had lost. */
export function withoutStandingSpans(document: DocumentNode, read: DocumentNode, reports: readonly Diagnostic[]): readonly Diagnostic[] {
  if (!reports.some(({ path }) => path !== undefined && SPAN_PLACE.test(path))) return reports
  const held = rowsOf(document)
  const after = rowsOf(read)
  if (held.length !== after.length) return reports
  const layouts = new Layouts()
  const indexes = new Map(held.map(({ path }, at) => [path, at]))
  // Each mark of a row can have a report, so a row is compared once.
  const standing = new Map<string, ReadonlySet<number | undefined>>()
  const standingIn = (row: string): ReadonlySet<number | undefined> => {
    const at = indexes.get(row) ?? -1
    const [placed, now] = [held[at], after[at]]
    const layout = placed === undefined ? undefined : layouts.of(placed)
    const found = layout === undefined || now === undefined ? new Set<number>() : standingSpans(layout, now.row)
    standing.set(row, found)
    return found
  }
  return reports.filter(({ path }) => {
    const [, row, cell] = SPAN_PLACE.exec(path ?? '') ?? []
    return row === undefined || !(standing.get(row) ?? standingIn(row)).has(Number(cell))
  })
}

/**
 * The reports of the column spans that `read` lost and that no path in `known` names. The escapes that give a row back one
 * joined cell can join others, which leaves as many cells as before.
 */
export function unnamedSpanLosses(document: DocumentNode, read: DocumentNode, known: ReadonlySet<string | undefined>): Diagnostic[] {
  const held = rowsOf(document)
  const after = rowsOf(read)
  if (held.length !== after.length) return []
  const layouts = new Layouts()
  return held.flatMap((placed, at) => {
    const now = after[at]
    const layout = layouts.of(placed)
    if (now === undefined || layout === undefined || isCovered(`${placed.path}/span`, known)) return []
    return lostColumnMarks(layout, now.row).flatMap(({ at: cell, place }) => {
      const path = `${placed.path}/children/${place ?? cell}`
      if (known.has(`${placed.path}/children/${cell}`) || known.has(path)) return []
      return cellLoss(placed, place ?? cell, place === undefined ? 'colspan' : 'span')
    })
  })
}

function rowsByKey(rows: readonly PlacedRow[], clean: Clean): Map<string, PlacedRow[]> {
  const found = new Map<string, PlacedRow[]>()
  for (const placed of rows) {
    const key = clean(treeKey(placed.row))
    const same = found.get(key)
    if (same === undefined) found.set(key, [placed])
    else same.push(placed)
  }
  return found
}

/**
 * The reports of the cells of `document` that are cells of `written` and no more of `read`, and of the columns and
 * spans that went with them. `known` holds the paths reported so far, and `clean` takes the escapes and stand-ins out of
 * a key of either.
 * A row that does not show which cells they are has none.
 */
export function joinedCellLosses(document: DocumentNode, written: () => DocumentNode, read: DocumentNode,
  known: ReadonlySet<string | undefined>, clean: Clean): Diagnostic[] {
  const held = rowsOf(document)
  const after = rowsOf(read)
  const open = held.filter(({ path }) => !isCovered(path, known))
  if (open.length === 0 || hasSameCells(held, after)) return []
  const before = rowsOf(written())
  if (before.length !== after.length || hasSameCells(before, after)) return []
  const own = standing(held, before.length, known) ?? standing(open, before.length, known)
  // A reported block can hold rows in the tree that the source has none for. Then a row stands for the only equal one.
  const byKey = own === undefined ? rowsByKey(open, clean) : undefined
  const placedRow = (at: number, { row }: PlacedRow): PlacedRow | undefined => {
    if (byKey === undefined) return own?.[at]
    const [only, ...others] = byKey.get(clean(treeKey(row))) ?? []
    return others.length === 0 ? only : undefined
  }
  const losses = new Map<string | undefined, Diagnostic>()
  const joined = new Set<TableNode>()
  const layouts = new Layouts()
  for (const [at, now] of after.entries()) {
    const was = before[at]
    if (was === undefined || now.row.children.length >= was.row.children.length) continue
    const found = rowLosses(placedRow(at, was), was, now, known, clean, layouts)
    if (found.length > 0) joined.add(was.table)
    for (const loss of found) losses.set(loss.path, loss)
  }
  const placedAt = (at: number): PlacedRow | undefined => {
    const row = before[at]
    const placed = row === undefined ? undefined : placedRow(at, row)
    return placed === undefined || isCovered(placed.path, known) ? undefined : placed
  }
  for (const [at, { table }] of before.entries()) {
    if (!joined.has(table)) continue
    for (const loss of spanLosses({ before, after, placedAt }, at, known, clean, layouts)) losses.set(loss.path, loss)
  }
  return [...losses.values()]
}
