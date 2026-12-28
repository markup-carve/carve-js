import type { DocumentNode, TableCellNode } from '../../src/index.ts'
import { holdsBlocks } from './html-list-table.ts'
import type { ImportDiagnostic } from './kit.ts'

/** The same text in carve-php and carve-rs. */
export const LIST_TABLE_HINT = 'The blocks in the cells of this table were flattened; the import option listTable (--list-table) keeps them'

/** The pointer steps from a table to a cell: group, row and cell, each `children/N`. */
const CELL_STEPS = 6

function holdsLostBlocks(value: unknown): boolean {
  return isCell(value) && holdsBlocks(value)
}

function isCell(value: unknown): value is TableCellNode {
  return typeof value === 'object' && value !== null && Reflect.get(value, 'type') === 'table_cell'
}

/** The path of the outermost table whose blocks the option keeps, for the loss of a cell of blocks; a caption holds no list table. */
function outermostTable(document: DocumentNode, entry: ImportDiagnostic): string | undefined {
  if (entry.code !== 'structure-unspellable' || entry.path === undefined || entry.path.includes('/caption/')) return undefined
  const steps = entry.path.split('/')
  let value: unknown = document
  let table: string | undefined
  for (const [at, step] of steps.entries()) {
    if (at === 0) continue
    if (typeof value !== 'object' || value === null) return undefined
    value = Reflect.get(value, step)
    if (table === undefined && holdsLostBlocks(value)) table = steps.slice(0, at + 1 - CELL_STEPS).join('/')
  }
  return holdsLostBlocks(value) ? table : undefined
}

/** Whether `a` stands before `b`; the paths hold `children` steps only, so the first index that differs decides. */
function isBefore(a: string, b: string): boolean {
  let at = 0
  while (at < a.length && a.charCodeAt(at) === b.charCodeAt(at)) at++
  const step = a.lastIndexOf('/', at - 1) + 1
  const order = Number.parseInt(a.slice(step), 10) - Number.parseInt(b.slice(step), 10)
  return order === 0 ? a.length < b.length : order < 0
}

/** The entries that carry the hint: of each outermost table the first cell, wherever the writer reports it. */
function hintedEntries(document: DocumentNode, diagnostics: readonly ImportDiagnostic[]): Set<ImportDiagnostic> {
  const first = new Map<string, ImportDiagnostic>()
  let current: { table: string, cell: string } | undefined
  for (const entry of diagnostics) {
    const path = entry.path
    if (path === undefined) continue
    // Most losses stand behind the named cell of the table read last.
    if (current !== undefined && path.startsWith(current.table) && !isBefore(path, current.cell)) continue
    const table = outermostTable(document, entry)
    if (table === undefined) continue
    const known = first.get(table)?.path
    if (known !== undefined && !isBefore(path, known)) continue
    first.set(table, entry)
    current = { table: `${table}/`, cell: path }
  }
  return new Set(first.values())
}

/** C2-M-112: the first flattened cell of each outermost table names the option that keeps its blocks. */
export function hintListTables(document: DocumentNode, diagnostics: ImportDiagnostic[]): ImportDiagnostic[] {
  const hinted = hintedEntries(document, diagnostics)
  if (hinted.size === 0) return diagnostics
  return diagnostics.map((entry) => hinted.has(entry) ? { ...entry, message: LIST_TABLE_HINT } : entry)
}
