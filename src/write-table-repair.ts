// C2-W-067, C2-W-088, C2-W-117: the escape rounds judge a whole group, so a loss in one cell of a table hides a missing
// escape in another one. The rows of a written table that do not read back as their cells can are written again on their
// own, and content that is still gone is reported.
import {
  DEFINITION_TYPES, type DocumentNode, forEachSlot, isInlineParent, isQualifiedExtension, type Node, type TableNode, type TableRowNode,
} from './ast.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { CellForms, type CellItem, type NodeLoss, sameCell } from './write-cell-forms.ts'
import {
  cellTable, contentCells, crossesRows, differingRows, type FormRow, type FormTable, formTable, lossyRows, missingContent, partsOf,
  RowLines, sameGroups, sameRow, type TablePart,
} from './write-form-tables.ts'
import { lostText } from './write-live-text.ts'
import { parseRepaired } from './write-readback.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { CELL_PIPE } from './write-tables.ts'
import { isLostWhole, lose, type RepairWriter, type ReadbackWriter, type Writer } from './write-state.ts'

type TableWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'alignTables' | 'delimitedTables'>

/** What the repair takes from the writer (write.ts), which imports this module. */
interface RepairSteps {
  /** Writes a document of its own, with the facts of its tables. The losses are left to the caller. */
  alone(document: DocumentNode, facts: { nodes: { path: string, sourceFormat: string }[] }): string
  /** Escapes what `source` reads as beside the tree and the reported texts `lost` (write-live-text.ts). */
  escapeLive(document: DocumentNode, source: string, lost: readonly string[]): string
}

type Content = DocumentNode['children'][number]
type Definition = Extract<Content, { type: 'footnote' | 'link_reference_definition' | 'abbreviation_def' | 'snippet_definition' |
  'citation_definition' }>

const isDefinition = (node: Node): node is Definition => DEFINITION_TYPES.includes(node.type)

/** The field that holds the content of a leaf. */
const CONTENT_FIELDS: readonly string[] = ['value', 'href', 'src']

/** The rows of the tables, by table and row index. */
type Rows<T> = Map<number, Map<number, T>>

interface NewRow {
  readonly form: FormRow
  readonly lines: readonly string[]
}

/** A cell as its own source reads, and that source without its pipes, null where it takes more than one line. */
interface CellSource {
  readonly items: readonly CellItem[]
  readonly line: string | null
}

const keyOf = (items: readonly CellItem[]): string => items.map(({ node }) => treeKey(node)).join()

function put<T>(rows: Rows<T>, table: number, index: number, value: T): void {
  const found = rows.get(table)
  if (found === undefined) rows.set(table, new Map([[index, value]]))
  else found.set(index, value)
}

const rowAt = <T>(rows: Rows<T>, table: number, index: number): T | undefined => rows.get(table)?.get(index)

function mapRows<T, U>(rows: Rows<T>, change: (value: T, table: number, index: number) => U | undefined): Rows<U> {
  const out: Rows<U> = new Map()
  for (const [table, found] of rows) {
    for (const [index, value] of found) {
      const changed = change(value, table, index)
      if (changed !== undefined) put(out, table, index, changed)
    }
  }
  return out
}

/** The nodes that the source of `node` holds: an extension writes its source, or its fallback where it is lost. */
function writtenChildren(w: TableWriter, node: Node): Node[] {
  if (isQualifiedExtension(node)) return isLostWhole(w, node) ? [...node.fallback ?? node.children ?? []] : []
  const found: Node[] = []
  if (node.type === 'include') return found
  forEachSlot(node, (nodes, step) => {
    if (isWrittenSlot(node, step)) for (const each of nodes) found.push(each)
  })
  return found
}

/** The tables of the written document in their order, and the definitions that their cells may use. */
class WrittenTables {
  readonly tables: TableNode[] = []
  readonly definitions: Definition[] = []
  /** Whether a block of the document holds both a table and a loss. */
  hasLoss = false

  constructor(w: TableWriter, document: DocumentNode) {
    for (const block of document.children) {
      const before = this.tables.length
      const lost = this.add(w, block)
      this.hasLoss ||= lost && this.tables.length > before
    }
  }

  /** Adds what stands in `block`, and returns whether that holds a loss. */
  private add(w: TableWriter, block: Node): boolean {
    let lost = false
    const pending = [block]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      lost ||= w.lost.has(node)
      if (isDefinition(node)) this.definitions.push(node)
      if (node.type === 'table') {
        this.tables.push(node)
        // No table and no definition stands in a table.
        if (lost) continue
      }
      for (const child of writtenChildren(w, node).reverse()) pending.push(child)
    }
    return lost
  }
}

export class TableRepair {
  private readonly w: TableWriter
  private readonly extensions: DocumentNode['extensions']
  private readonly steps: RepairSteps
  private readonly forms: CellForms
  /** The forms of a source, whose losses are none of the tree. */
  private readonly readForms = new CellForms(null)
  private definitions: readonly Definition[] = []
  private wanted: FormTable[] = []

  constructor(w: TableWriter, extensions: DocumentNode['extensions'], steps: RepairSteps) {
    this.w = w
    this.extensions = extensions
    this.steps = steps
    this.forms = new CellForms((node) => isLostWhole(w, node))
  }

  /** `source`, the written `document`, with the rows that now read back. Reports what its tables still lose. */
  repair(document: DocumentNode, source: string): string {
    const { entries } = this.w.losses
    if (entries.length === 0 || entries.some(({ code }) => code === 'writer-refused')) return source
    const written = new WrittenTables(this.w, document)
    if (!written.hasLoss) return source
    this.definitions = written.definitions
    const read = this.tablesOf(source)
    if (read.length !== written.tables.length) return source
    this.wanted = written.tables.map((table, at) => this.w.delimitedTables.has(table) ? { table, rows: [] }
      : formTable(this.forms, table, read[at]))
    const failed: Rows<FormRow> = new Map()
    this.wanted.forEach((table, at) => {
      const other = read[at]
      const rows = table.rows.length === other?.rows.length ? lossyRows(table, other) : null
      if (rows !== null && rows.size > 0) failed.set(at, rows)
    })
    if (failed.size === 0) {
      this.settleColumns(read)
      return source
    }
    const lines = new RowLines(source)
    // The padding of a cell is that of its column.
    const open: Rows<FormRow> = new Map(failed)
    if (this.w.alignTables) for (const at of failed.keys()) open.set(at, new Map(this.wanted[at]?.rows.entries()))
    const rows = this.better(this.rewrittenOnce(open), read)
    const [placed, placedTables, kept] = this.placed(lines, source, read, rows)
    const [result, now] = this.escaped(document, placed, placedTables, failed)
    this.settle(kept, now)
    this.settleColumns(now)
    this.report(failed, now)
    return result
  }

  /**
   * `source`, which reads as `now`, as the write ends: where one of the rows `failed` still does not read back, the texts
   * behind it are escaped before a report names them.
   */
  private escaped(document: DocumentNode, source: string, now: FormTable[], failed: Rows<FormRow>): [string, FormTable[]] {
    const open = mapRows(failed, (row, table, index) => {
      const back = now[table]?.rows[index]
      return back !== undefined && sameRow(row, back) ? undefined : row
    })
    if (open.size === 0) return [source, now]
    const { entries, nodes, steps } = this.w.losses
    const lost = entries.flatMap((entry, at) => {
      const node = nodes[at] ?? null
      const step = steps?.get(entry)
      return node === null || (step !== undefined && step !== '/value') ? [] : lostText(node, step === undefined ? null : 'value')
    })
    const escaped = this.steps.escapeLive(document, source, lost)
    const tables = escaped === source ? now : this.tablesOf(escaped)
    return tables.length === now.length ? [escaped, tables] : [source, now]
  }

  private tablesOf(source: string): FormTable[] {
    const found: FormTable[] = []
    const pending: Node[] = [parseRepaired(this.w, source)]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (node.type === 'table') found.push(formTable(this.readForms, node))
      if (node.type === 'table' || isInlineParent(node)) continue
      for (const child of writtenChildren(this.w, node).reverse()) pending.push(child)
    }
    return found
  }

  private documentOf(children: Content[]): DocumentNode {
    const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
    if (this.extensions !== undefined) document.extensions = this.extensions
    return document
  }

  /** Each part on its own, as its source reads and with the lines of its rows. */
  private read(tables: readonly TableNode[]): { source: RowLines, tables: FormTable[] } {
    if (tables.length === 0) return { source: new RowLines(''), tables: [] }
    const nodes = tables.map((_, at) => ({ path: `/children/${at}`, sourceFormat: 'pipe' }))
    const source = this.steps.alone(this.documentOf([...tables, ...this.definitions]), { nodes })
    const found = this.tablesOf(source).slice(0, tables.length)
    return { source: new RowLines(source), tables: found.length === tables.length ? found : [] }
  }

  /** `rewritten`, where equal rows that are written on their own share one write. */
  private rewrittenOnce(open: Rows<FormRow>): Rows<NewRow> {
    const isShared = this.wanted.map(({ table }) => !this.w.alignTables && !crossesRows(table))
    const first = new Map<string, FormRow>()
    const written = new Map<FormRow, NewRow>()
    const distinct = mapRows(open, (form, table) => {
      const key = isShared[table] === true ? treeKey(form.row) : null
      if (key === null) return form
      if (first.has(key)) return undefined
      first.set(key, form)
      return form
    })
    mapRows(this.rewritten(distinct), (row, table, index) => {
      const form = rowAt(distinct, table, index)
      if (form !== undefined) written.set(form, row)
    })
    return mapRows(open, (form, table) => {
      const found = written.get((isShared[table] === true ? first.get(treeKey(form.row)) : undefined) ?? form)
      return found === undefined ? undefined : { form: { row: form.row, cells: found.form.cells }, lines: found.lines }
    })
  }

  /**
   * New lines for the rows `open`, with what they read as: the row written alone; the sources of its cells, each written
   * alone, side by side; the row with each cell as its own source reads; or the row as its own source reads. The first
   * that reads back is taken, and side by side where none does.
   */
  private rewritten(open: Rows<FormRow>): Rows<NewRow> {
    const done: Rows<NewRow> = new Map()
    const isOpen = <T>(value: T, table: number, index: number): T | undefined =>
      rowAt(done, table, index) === undefined ? value : undefined
    const alone = this.write(open, done)
    const left = mapRows(open, isOpen)
    if (left.size === 0) return done
    const cells = this.cellSources(left)
    const forms = mapRows(left, ({ row, cells: own }) => ({ row, cells: own.map((items) => cells.get(keyOf(items))?.items ?? items) }))
    const joined = this.joined(left, cells)
    mapRows(joined, (row, table, index) => {
      const form = rowAt(forms, table, index)
      if (form !== undefined && sameRow(form, row.form)) put(done, table, index, row)
    })
    const untried = mapRows(mapRows(forms, isOpen), (form, table, index) => {
      const own = rowAt(left, table, index)
      return own !== undefined && sameRow(form, own) ? undefined : form
    })
    const read = this.write(untried, done)
    const rest = mapRows(mapRows(forms, isOpen), (form, table, index) => {
      const row = rowAt(joined, table, index)
      if (row !== undefined) put(done, table, index, row)
      return row === undefined ? asRead(form.row, form, rowAt(read, table, index) ?? rowAt(alone, table, index)) : undefined
    })
    this.write(rest, done)
    return done
  }

  /** Writes the rows `forms`, adds those that read back to `done` and returns what the source of each reads as. */
  private write(forms: Rows<FormRow>, done: Rows<NewRow>): Rows<FormRow> {
    const parts: { at: number, part: TablePart }[] = []
    const isFieldLost = (node: Node, field: string): boolean => this.w.lost.holds(node, field)
    this.wanted.forEach((table, at) => {
      const rows = forms.get(at)
      if (rows === undefined) return
      for (const part of partsOf(table, rows, this.w.alignTables, isFieldLost)) parts.push({ at, part })
    })
    const { source, tables } = this.read(parts.map(({ part }) => part.table))
    const read: Rows<FormRow> = new Map()
    parts.forEach(({ at, part }, place) => {
      const table = tables[place]
      if (table?.rows.length !== part.indexes.length) return
      const lines = source.of(table)
      part.indexes.forEach((index, row) => {
        const form = rowAt(forms, at, index)
        const back = table.rows[row]
        if (form === undefined || back === undefined) return
        put(read, at, index, back)
        const written = lines[row]
        if (written !== undefined && sameRow(form, back) && sameFields(form, back)) put(done, at, index, { form, lines: written })
      })
    })
    return read
  }

  /** Each distinct cell of `rows` as its own source reads, with that source where it is one line. */
  private cellSources(rows: Rows<FormRow>): Map<string, CellSource> {
    const cells = new Map<string, readonly CellItem[]>()
    mapRows(rows, ({ cells: own }) => { for (const items of own) if (items.length > 0) cells.set(keyOf(items), items) })
    const { source, tables } = this.read([...cells.values()].map(cellTable))
    const read = new Map<string, CellSource>([['', { items: [], line: '' }]])
    ;[...cells.keys()].forEach((key, at) => {
      const table = tables[at]
      const items = table?.rows.length === 1 && table.rows[0]?.cells.length === 1 ? table.rows[0].cells[0] : undefined
      if (table === undefined || items === undefined) return
      const [line, further] = source.of(table)[0] ?? []
      read.set(key, { items, line: line === undefined || further !== undefined ? null : line.slice(1, -1).trim() })
    })
    return read
  }

  /** The rows of `rows` without fields or spans that the sources `cells`, side by side, read as. */
  private joined(rows: Rows<FormRow>, cells: ReadonlyMap<string, CellSource>): Rows<NewRow> {
    const lines: { table: number, index: number, form: FormRow, line: string }[] = []
    mapRows(rows, (form, table, index) => {
      const sources = form.cells.map((items) => cells.get(keyOf(items))?.line)
      if (this.w.alignTables || !isBare(form.row) || sources.some((line) => typeof line !== 'string')) return
      lines.push({ table, index, form, line: `${CELL_PIPE} ${sources.join(` ${CELL_PIPE} `)} ${CELL_PIPE}` })
    })
    const found: Rows<NewRow> = new Map()
    if (lines.length === 0) return found
    const definitions = this.definitions.length === 0 ? '' : this.steps.alone(this.documentOf([...this.definitions]), { nodes: [] })
    const tables = this.tablesOf(`${lines.map(({ line }) => `${line}\n`).join('\n')}\n${definitions}`)
    if (tables.length < lines.length) return found
    lines.forEach(({ table, index, form, line }, at) => {
      const read = tables[at]?.rows.length === 1 ? asRead(form.row, form, tables[at].rows[0]) : undefined
      if (read !== undefined) put(found, table, index, { form: read, lines: [line] })
    })
    return found
  }

  /** Those of `rows` that give back more than the first source, `read`, does. */
  private better(rows: Rows<NewRow>, read: readonly FormTable[]): Rows<NewRow> {
    return mapRows(rows, (row, table, index) => {
      const wanted = this.wanted[table]?.rows[index]
      const before = read[table]?.rows[index]
      if (wanted === undefined || before === undefined) return undefined
      return sameRow(wanted, row.form) || this.missing(wanted, row.form).length < this.missing(wanted, before).length ? row : undefined
    })
  }

  private missing(wanted: FormRow, read: FormRow): NodeLoss[] {
    return wanted.cells.flatMap((items, at) => this.missingOf(items, read.cells[at] ?? []))
  }

  private missingOf(items: readonly CellItem[], back: readonly CellItem[]): NodeLoss[] {
    return missingContent(this.readForms, items, back, (node) => this.w.lost.has(node))
  }

  /** The source with the lines of `rows`, without those of a table that then does not read back as before or as wanted. */
  private placed(lines: RowLines, source: string, read: FormTable[], rows: Rows<NewRow>): [string, FormTable[], Rows<NewRow>] {
    let kept: Rows<NewRow> = new Map([...rows].filter(([at, found]) => read[at] !== undefined && lines.has(read[at], found.keys())))
    for (let round = 0; round < 2 && kept.size > 0; round++) {
      const next = lines.with(read, mapRows(kept, (row) => row.lines))
      const now = this.tablesOf(next)
      const isHeld = ([at, found]: [number, Map<number, NewRow>]): boolean =>
        now.length === read.length && holdsRows(read[at], now[at], found)
      const holds: Rows<NewRow> = new Map([...kept].filter(isHeld))
      if (holds.size === kept.size) return [next, now, kept]
      kept = holds
    }
    return [source, read, new Map<number, Map<number, NewRow>>()]
  }

  /** Takes back the losses that the first write reported in the cells and tables that the new rows give back. */
  private settle(rows: Rows<NewRow>, now: readonly FormTable[]): void {
    const settled = new Set<Node>()
    for (const [at, found] of rows) {
      const wanted = this.wanted[at]
      if (wanted === undefined) continue
      for (const [index, row] of wanted.rows.entries()) {
        const form = found.get(index)?.form
        if (form !== undefined) this.addSettled(settled, row, form)
      }
      if (differingRows(wanted, now[at]).size > 0 || !sameGroups(wanted.table, now[at]?.table)) continue
      for (const node of [wanted.table, ...wanted.table.children]) settled.add(node)
    }
    const known = new Set(this.forms.losses.map(([node]) => node))
    this.takeBack((node, field) => settled.has(node) && !known.has(node) && (field === null || field === 'value'))
  }

  /** Takes back the loss of the columns of each table whose source, which reads as `now`, has the same ones. */
  private settleColumns(now: readonly FormTable[]): void {
    const settled = new Set<Node>()
    this.wanted.forEach(({ table }, at) => {
      const columns = now[at]?.table.columns ?? []
      if (this.w.lost.holds(table, 'columns') && table.columns.length === columns.length &&
        columns.every((column, index) => treesEqual(column, table.columns[index] ?? table))) settled.add(table)
    })
    if (settled.size > 0) this.takeBack((node, field) => settled.has(node) && field === 'columns')
  }

  private takeBack(isSettled: (node: Node, field: string | null) => boolean): void {
    const { losses, lost } = this.w
    const stays = losses.entries.map((entry, at) => {
      const node = losses.nodes[at] ?? null
      const field = losses.steps?.get(entry)?.slice(1) ?? null
      if (node === null || !isSettled(node, field)) return true
      lost.drop(node, field)
      return false
    })
    losses.entries = losses.entries.filter((_, at) => stays[at])
    losses.nodes = losses.nodes.filter((_, at) => stays[at])
  }

  private addSettled(settled: Set<Node>, wanted: FormRow, form: FormRow): void {
    if (sameRow(wanted, form)) settled.add(wanted.row)
    contentCells(wanted.row).forEach((cell, at) => {
      if (!sameCell(wanted.cells[at] ?? [], form.cells[at] ?? [])) return
      const pending: Node[] = [cell]
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        settled.add(node)
        for (const child of writtenChildren(this.w, node)) pending.push(child)
      }
    })
  }

  /** Reports what the rows `failed` of the first write lose in the source, which reads as `now`. */
  private report(failed: Rows<FormRow>, now: readonly FormTable[]): void {
    const known = new Map<Node, NodeLoss[]>()
    for (const loss of this.forms.losses) known.set(loss[0], [...known.get(loss[0]) ?? [], loss])
    mapRows(failed, (wanted, at, index) => {
      const back = now[at]?.rows[index]
      const above = new Map<Node, Node>()
      this.placeNodes(wanted.row, above, (node) => { for (const [, field] of known.get(node) ?? []) lose(this.w, node, field) })
      if (back === undefined || this.isLost(wanted.row, above)) return
      const cells = contentCells(wanted.row)
      wanted.cells.forEach((items, column) => {
        const read = back.cells[column] ?? []
        const cell = cells[column]
        if (cell === undefined || sameCell(items, read)) return
        const missing = this.missingOf(items, read)
        // A cell that takes in more than its content does not read back itself.
        if (missing.length === 0) missing.push([cell.children[0] ?? cell, null])
        for (const [node, field] of missing) {
          if (!this.isLost(node, above)) lose(this.w, node, field)
        }
      })
    })
  }

  private placeNodes(root: Node, above: Map<Node, Node>, visit: (node: Node) => void): void {
    const pending: Node[] = [root]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      visit(node)
      for (const child of writtenChildren(this.w, node)) {
        above.set(child, node)
        pending.push(child)
      }
    }
  }

  /** Whether a report names `node`, the field of its content, or a node of its row that it stands in. */
  private isLost(node: Node, above: ReadonlyMap<Node, Node>): boolean {
    if (isLostWhole(this.w, node) || CONTENT_FIELDS.some((field) => this.w.lost.holds(node, field))) return true
    for (let at = above.get(node); at !== undefined; at = above.get(at)) if (isLostWhole(this.w, at)) return true
    return false
  }
}

/** The row `form` with the cells `read`, the ones that the row takes in left empty; undefined where it has more cells. */
function asRead(row: TableRowNode, form: FormRow, read: FormRow | undefined): FormRow | undefined {
  if (read === undefined || read.cells.length === 0 || read.cells.length > form.cells.length) return undefined
  return { row, cells: form.cells.map((_, at) => read.cells[at] ?? []) }
}

const CELL_FIELDS: ReadonlySet<string> = new Set(['type', 'header', 'children', 'pos'])

/** Whether nothing but the content of its cells is written for `row`. */
function isBare(row: TableRowNode): boolean {
  return row.attrs === undefined && row.children.every((cell) => !cell.header && Object.keys(cell).every((field) => CELL_FIELDS.has(field)))
}

/** Whether the cells of `read` have the fields of `wanted` that their source writes beside the content. */
function sameFields(wanted: FormRow, read: FormRow): boolean {
  const cells = contentCells(read.row)
  return contentCells(wanted.row).every((cell, at) => {
    const other = cells[at]
    return other === undefined || (cell.header === other.header && cell.align === other.align && cell.valign === other.valign)
  })
}

/** Whether `now` holds the new rows, and each other row as `before` does. */
function holdsRows(before: FormTable | undefined, now: FormTable | undefined, rows: ReadonlyMap<number, NewRow>): boolean {
  if (before === undefined || now === undefined || before.rows.length !== now.rows.length) return false
  return before.rows.every((row, at) => {
    const next = now.rows[at]
    const added = rows.get(at)
    if (next === undefined) return false
    return added === undefined ? sameRow(row, next) : sameRow(added.form, next) && sameFields(added.form, next)
  })
}
