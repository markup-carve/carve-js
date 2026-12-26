// C2-W-117: the reports of cells that a code span joins. A backslash does not keep a backtick from closing a span, so an
// escape put into a written source (write-stray-code.ts) can close one that starts in the cell before it.
import { type DocumentNode, forEachSlot, type Node, type TableNode, type TableRowNode } from './ast.ts'
import { treeKey } from './ast-json.ts'
import type { Diagnostic } from './diagnostics.ts'
import { contentCells } from './write-form-tables.ts'
import { lossOf } from './write-state.ts'

interface PlacedRow {
  readonly row: TableRowNode
  readonly path: string
  readonly table: TableNode
  readonly tablePath: string
}

/** The table rows that the source of `document` holds, with their paths in document order. An include is one line of it. */
function rowsOf(document: DocumentNode): PlacedRow[] {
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

function cellLosses({ row, path }: PlacedRow): Diagnostic[] {
  return contentCells(row).map((cell) => ({ ...lossOf(cell, null), path: `${path}/children/${row.children.indexOf(cell)}` }))
}

function hasSameCells(rows: readonly PlacedRow[], others: readonly PlacedRow[]): boolean {
  return rows.length === others.length &&
    rows.every(({ row }, at) => contentCells(row).length === contentCells(others[at]?.row ?? row).length)
}

/** Whether a report names a node around `path`: it counts for what is below it. */
function isCovered(path: string, known: ReadonlySet<string | undefined>): boolean {
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) if (known.has(path.slice(0, end))) return true
  return false
}

/** The reports of a row that reads as `now` in place of `was`. Undefined where the join does not show. */
function rowLosses(placed: PlacedRow | undefined, was: PlacedRow, now: PlacedRow, known: ReadonlySet<string | undefined>,
  clean: Clean): Diagnostic[] | undefined {
  const wanted = contentCells(was.row)
  const read = contentCells(now.row)
  if (read.length >= wanted.length) return []
  if (placed === undefined) return undefined
  if (isCovered(placed.path, known)) return []
  const cells = standing(cellLosses(placed), wanted.length, known)
  const keysOf = (nodes: readonly Node[]): string[] => nodes.map((node) => clean(treeKey(node)))
  const taken = takenCells(keysOf(wanted), keysOf(read))
  if (taken === undefined || cells === undefined) return undefined
  const { table, tablePath } = placed
  const isKept = was.table.columns.length === now.table.columns.length
  const columns = isKept ? [] : [{ ...lossOf(table, 'columns'), path: `${tablePath}/columns` }]
  return [...columns, ...taken.flatMap((at) => cells[at] ?? [])]
}

/**
 * The reports of the cells of `document` that are cells of `written` and no more of `read`, and of the columns that went
 * with them. `known` holds the paths reported so far, and `clean` takes the escapes and stand-ins out of a key of either.
 * Undefined where the rows do not show which cells they are.
 */
export function joinedCellLosses(document: DocumentNode, written: () => DocumentNode, read: DocumentNode,
  known: ReadonlySet<string | undefined>, clean: Clean): Diagnostic[] | undefined {
  const held = rowsOf(document)
  const after = rowsOf(read)
  const open = held.filter(({ path }) => !isCovered(path, known))
  if (open.length === 0 || hasSameCells(held, after)) return []
  const before = rowsOf(written())
  if (before.length !== after.length) return undefined
  if (hasSameCells(before, after)) return []
  const own = standing(held, before.length, known) ?? standing(open, before.length, known)
  const losses = new Map<string | undefined, Diagnostic>()
  for (const [at, now] of after.entries()) {
    const was = before[at]
    const found = was && rowLosses(own?.[at], was, now, known, clean)
    if (found === undefined) return undefined
    for (const loss of found) losses.set(loss.path, loss)
  }
  return [...losses.values()]
}
