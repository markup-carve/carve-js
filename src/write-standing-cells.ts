// C2-W-124: a loss is reported at the node that did not read back. The write compares the cells of a row by their place, so
// behind cells that its source joined, it also reports cells that stand there.
import { pushAll } from './arrays.ts'
import type { DocumentNode, TableCellNode, TableRowNode } from './ast.ts'
import { treeKey } from './ast-json.ts'
import { type Diagnostic, inDocumentOrder } from './diagnostics.ts'
import { cellLoss, isCovered, Layouts, type PlacedRow, rowsOf } from './write-joined-cells.ts'
import { isWideCell } from './write-span-limit.ts'
import type { RowLayout } from './write-spans.ts'
import { CELL_PIPE } from './write-tables.ts'

const STEP = '/children/'

/** The reports in a row by its cells: of a cell itself, of its content and of its other fields. */
class CellReports {
  readonly whole = new Map<number, Diagnostic[]>()
  readonly inside = new Map<number, Diagnostic[]>()
  readonly fields = new Map<number, Diagnostic[]>()

  add(cell: number, field: string | undefined, report: Diagnostic): void {
    const reports = field === undefined ? this.whole : field === 'children' ? this.inside : this.fields
    const found = reports.get(cell)
    if (found === undefined) reports.set(cell, [report])
    else found.push(report)
  }
}

/** The reports in the rows of a table by the paths of the rows, which `paths` holds. */
function reportsByRow(paths: ReadonlySet<string>, reports: readonly Diagnostic[]): Map<string, CellReports> {
  const rows = new Map<string, CellReports>()
  for (const report of reports) {
    const path = report.path ?? ''
    let end = path.lastIndexOf(STEP)
    while (end > 0 && !paths.has(path.slice(0, end))) end = path.lastIndexOf(STEP, end - 1)
    if (end <= 0) continue
    const row = path.slice(0, end)
    const [cell = '', field] = path.slice(end + STEP.length).split('/', 2)
    const found = rows.get(row) ?? new CellReports()
    rows.set(row, found)
    found.add(Number(cell), field, report)
  }
  return rows
}

const pipesIn = (cell: TableCellNode | undefined): number => cell === undefined ? 0 : treeKey(cell).split(CELL_PIPE).length - 1

/**
 * The place in the source `read` of each cell of the tree's row, undefined for one that another cell took in. A cell that
 * joins others holds the pipes between them. None where the source joins no cells, or where the pipes do not add up, as
 * beside a cell that lost a pipe of its own.
 */
function placesInJoined({ cells, places }: RowLayout, read: readonly TableCellNode[]): (number | undefined)[] | undefined {
  if (read.length >= cells.length) return undefined
  const found = new Map<number, number>()
  let place = 0
  for (const [at, cell] of read.entries()) {
    found.set(place, at)
    let pipes = pipesIn(cell) - pipesIn(cells[place++])
    while (pipes > 0 && place < cells.length) pipes -= 1 + pipesIn(cells[place++])
    if (pipes !== 0) return undefined
  }
  return place === cells.length ? places.map((written) => found.get(written)) : undefined
}

/**
 * The place of each cell of a row with spans whose source has as many cells: a lost count or a value that the source cuts
 * short makes the write name the cells behind it too.
 */
function placesInSpanned({ cells, places, rowSpans, columnSpans }: RowLayout, { children }: TableRowNode): readonly number[] | undefined {
  const isSpanned = rowSpans.length > 0 || columnSpans.length > 0 || cells.some(({ span }) => span !== undefined)
  return isSpanned && children.length === cells.length ? places : undefined
}

/** The places of `cells` by their content, undefined for a content that more than one of them has. */
function singleContents(cells: readonly TableCellNode[]): Map<string, number | undefined> {
  const places = new Map<string, number | undefined>()
  for (const [at, { children }] of cells.entries()) {
    const content = children.map(treeKey).join()
    places.set(content, places.has(content) ? undefined : at)
  }
  return places
}

/** The cell that a `^` joins in the tree: its row, its place there, and how many rows the mark stands below it. */
interface MarkOwner {
  readonly row: number
  readonly at: number
  readonly below: number
}

/** The rows of a tree and those of its source. */
class RowPlaces {
  private readonly layouts = new Layouts()
  private readonly found = new Map<number, (number | undefined)[] | undefined>()
  private readonly byContent = new Map<number, ReadonlyMap<number, number>>()
  private owners: ReadonlyMap<string, MarkOwner> | undefined

  private readonly held: readonly PlacedRow[]
  private readonly after: readonly PlacedRow[]

  constructor(held: readonly PlacedRow[], after: readonly PlacedRow[]) {
    this.held = held
    this.after = after
  }

  layoutOf(row: number): RowLayout | undefined {
    const placed = this.held[row]
    return placed === undefined ? undefined : this.layouts.of(placed)
  }

  /** The place in its source of each cell of a row whose source joins cells, as `placesInJoined` gives it. */
  joined(row: number): (number | undefined)[] | undefined {
    if (this.found.has(row)) return this.found.get(row)
    const [layout, read] = [this.layoutOf(row), this.after[row]]
    const places = layout === undefined || read === undefined ? undefined : placesInJoined(layout, read.row.children)
    this.found.set(row, places)
    return places
  }

  /** Whether the `^` at `at` in a row has the place `place` in the source below the cell that it joins in the tree. */
  isBelowOwn(row: number, at: number, place: number): boolean {
    this.owners ??= this.ownersOfMarks()
    const owner = this.owners.get(`${this.held[row]?.path}/children/${at}`)
    if (owner === undefined) return false
    return (this.after[owner.row]?.row.children[place]?.rowspan ?? 1) > owner.below && this.placeOf(owner.row, owner.at) === place
  }

  /** The place of a cell in its source. Where the pipes do not show it, its content does if no other cell of the row has the same. */
  private placeOf(row: number, at: number): number | undefined {
    const joined = this.joined(row)
    if (joined !== undefined) return joined[at]
    const [layout, read] = [this.layoutOf(row), this.after[row]?.row.children]
    return this.placesByContent(row).get(at) ?? (layout?.cells.length === read?.length ? layout?.places[at] : undefined)
  }

  private placesByContent(row: number): ReadonlyMap<number, number> {
    const known = this.byContent.get(row)
    if (known !== undefined) return known
    const places = new Map<number, number>()
    const read = singleContents(this.after[row]?.row.children ?? [])
    for (const [content, at] of singleContents(this.held[row]?.row.children ?? [])) {
      const place = read.get(content)
      if (at !== undefined && place !== undefined) places.set(at, place)
    }
    this.byContent.set(row, places)
    return places
  }

  /** The owners by the paths of the marks. The rows of a table in a cell stand between those of the table around it. */
  private ownersOfMarks(): Map<string, MarkOwner> {
    const tables = new Map<string, number[]>()
    for (const [row, { tablePath }] of this.held.entries()) {
      const rows = tables.get(tablePath)
      if (rows === undefined) tables.set(tablePath, [row])
      else rows.push(row)
    }
    const owners = new Map<string, MarkOwner>()
    for (const rows of tables.values()) for (const [index, row] of rows.entries()) this.addOwners(owners, rows, index, row)
    return owners
  }

  private addOwners(owners: Map<string, MarkOwner>, rows: readonly number[], index: number, row: number): void {
    for (const { at, marks } of this.layoutOf(row)?.rowSpans ?? []) {
      for (const [step, mark] of marks.entries()) {
        const marked = this.held[rows[index + 1 + step] ?? -1]
        if (marked !== undefined && mark !== undefined) owners.set(`${marked.path}/children/${mark}`, { row, at, below: step + 1 })
      }
    }
  }
}

/** The report of a span. Its place in the row does not refute it, as a cell can stand without its marks. */
const SPAN_FIELD = /\/(?:colspan|rowspan|span)$/u

const lengthsOf = (spans: RowLayout['rowSpans']): Map<number, number> => new Map(spans.map(({ at, marks }) => [at, marks.length + 1]))

/** Whether the cell `read` holds what `own` does. A join can cut the spans of a cell short and take in its attributes. */
const holdsContent = ({ span, children }: TableCellNode, read: TableCellNode): boolean =>
  span === read.span && children.length === read.children.length && children.every((child, at) => {
    const other = read.children[at]
    return other !== undefined && treeKey(child) === treeKey(other)
  })

/** Whether `read` is the cell `own` with all of its fields. The report of a whole cell counts for its spans too. */
function isSameCell(own: TableCellNode, read: TableCellNode): boolean {
  return own.colspan === read.colspan && own.rowspan === read.rowspan && treeKey(own) === treeKey(read)
}

interface Correction {
  readonly dropped: readonly Diagnostic[]
  readonly added: readonly Diagnostic[]
}

/**
 * The reports in a row that name what stands in its source `read`, and those of the cells that another cell took in and
 * that have none in their place. The report of a cell counts for its fields and for the span of its `<` marks.
 */
function correctionOf(placed: PlacedRow, read: TableRowNode, { whole, inside, fields }: CellReports,
  rows: RowPlaces, row: number): Correction | undefined {
  const layout = rows.layoutOf(row)
  const places = rows.joined(row) ?? (layout && placesInSpanned(layout, read))
  if (layout === undefined || places === undefined) return undefined
  const cells = placed.row.children
  const backOf = (at: number): TableCellNode | undefined => read.children[places[at] ?? -1]
  const [rowSpans, columns] = [lengthsOf(layout.rowSpans), lengthsOf(layout.columnSpans)]
  const isStanding = (at: number, isSame: (own: TableCellNode, back: TableCellNode) => boolean): boolean => {
    const [own, back] = [cells[at], backOf(at)]
    if (own === undefined || back === undefined) return false
    // A `^` that a join moved to another column joins another cell than its own.
    if (own.span === 'rowspan' && !rows.isBelowOwn(row, at, places[at] ?? -1)) return false
    // C2-W-145: the source holds a count past the limit as the columns that are written for it. Marks without a count give one.
    const count = columns.get(at)
    return isSame(isWideCell(own) || (own.colspan === undefined && count !== undefined) ? { ...own, colspan: count ?? 1 } : own, back)
  }
  const moved = [...whole].flatMap(([at, reports]) => isStanding(at, isSameCell) ? reports : [])
  // A lost span has a report of its own. One that the cell gained from a `^` in another column has none.
  const isGrown = (at: number): boolean =>
    (backOf(at)?.rowspan ?? 1) > (rowSpans.get(at) ?? 1) || (backOf(at)?.colspan ?? 1) > (columns.get(at) ?? 1)
  const content = [...inside].flatMap(([at, reports]) => isStanding(at, holdsContent) && !isGrown(at) ? reports : [])
  const same = [...fields].flatMap(([at, reports]) =>
    isStanding(at, isSameCell) ? reports.filter(({ path }) => cells[at]?.span === 'colspan' || !SPAN_FIELD.test(path ?? '')) : [])
  if (moved.length + content.length + same.length === 0) return undefined
  const unnamed = places.flatMap((place, at) => place === undefined && cells[at]?.span === undefined && !whole.has(at) ? [at] : [])
  const taken = new Set(unnamed.filter((at, index) => index < moved.length || !inside.has(at)))
  const marks = layout.columnSpans.flatMap((span) => taken.has(span.at) ? span.marks : [])
  const covered = [...[...taken].flatMap((at) => fields.get(at) ?? []),
    ...marks.flatMap((at) => at === undefined ? [] : fields.get(at) ?? []).filter(({ path }) => SPAN_FIELD.test(path ?? ''))]
  return { dropped: [...moved, ...content, ...same, ...covered], added: [...taken].flatMap((at) => cellLoss(placed, at, null)) }
}

/** The fields that no source holds at a `^` or a `<`. */
const MARK_FIELDS: readonly (keyof TableCellNode)[] =
  ['header', 'align', 'valign', 'scope', 'headerIds', 'attrs', 'lang', 'dir', 'metadata']
const IN_MARK_FIELD = new RegExp(`^.*/children/\\d+/(?:${MARK_FIELDS.join('|')})(?=/)`, 'u')

/** The reports of the own fields of span marks that no report names. That of the span of a mark does not count for them. */
function unnamedMarkFields(held: readonly PlacedRow[], reports: readonly Diagnostic[]): Diagnostic[] {
  const marks = held.flatMap((placed) => placed.row.children.flatMap((cell, at) => {
    const fields = cell.span === undefined ? [] : MARK_FIELDS.filter((field) => cell[field] !== undefined && cell[field] !== false)
    return fields.length === 0 ? [] : [{ placed, at, fields }]
  }))
  if (marks.length === 0) return []
  const known = new Set<string | undefined>()
  // A report can stand inside of a field.
  for (const { path = '' } of reports) known.add(path).add(IN_MARK_FIELD.exec(path)?.[0])
  return marks.flatMap(({ placed, at, fields }) => fields.flatMap((field) => {
    const path = `${placed.path}/children/${at}/${field}`
    return known.has(path) || isCovered(path, known) ? [] : cellLoss(placed, at, field)
  }))
}

/**
 * The `reports` of a write whose source reads as `read()`, without those of cells that stand behind joined ones, and with
 * those of the fields that a span mark lost with them.
 */
export function withSettledCells(document: DocumentNode, read: () => DocumentNode,
  reports: readonly Diagnostic[]): readonly Diagnostic[] {
  if (reports.length === 0) return reports
  const held = rowsOf(document)
  if (held.length === 0) return reports
  const { dropped, added } = standingCells(held, read, reports)
  const left = dropped.size === 0 ? reports : [...reports.filter((report) => !dropped.has(report)), ...added]
  const fields = unnamedMarkFields(held, left)
  return left === reports && fields.length === 0 ? reports : inDocumentOrder(document, [...left, ...fields])
}

/** The `reports` of cells that stand behind joined ones, and those that stand for them. */
function standingCells(held: readonly PlacedRow[], read: () => DocumentNode,
  reports: readonly Diagnostic[]): { dropped: ReadonlySet<Diagnostic>, added: readonly Diagnostic[] } {
  const dropped = new Set<Diagnostic>()
  const added: Diagnostic[] = []
  const rows = reportsByRow(new Set(held.map(({ path }) => path)), reports)
  const after = rows.size === 0 ? [] : rowsOf(read())
  if (after.length !== held.length) return { dropped, added }
  const places = new RowPlaces(held, after)
  for (const [at, placed] of held.entries()) {
    const found = rows.get(placed.path)
    const now = after[at]
    const correction = found === undefined || now === undefined ? undefined : correctionOf(placed, now.row, found, places, at)
    for (const report of correction?.dropped ?? []) dropped.add(report)
    pushAll(added, correction?.added ?? [])
  }
  return { dropped, added }
}
