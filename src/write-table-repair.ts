// C2-W-067, C2-W-088, C2-W-117: the escape rounds judge a whole group, so a loss in one cell of a table hides a missing
// escape in another one. The rows of a written table that do not read back as their cells can are written again on their
// own, and content that is still gone is reported.
import { pushAll } from './arrays.ts'
import {
  childNodes, DEFINITION_TYPES, type DocumentNode, forEachSlot, isInlineParent, isQualifiedExtension, type Node, type TableNode,
  type TableRowNode,
} from './ast.ts'
import { treeKey } from './ast-json.ts'
import { CellForms, type CellItem } from './write-cell-forms.ts'
import {
  cellTable, contentCells, crossesRows, type FormRow, type FormTable, formTable, lossyRows, partsOf, RowLines, sameRow, type TablePart,
} from './write-form-tables.ts'
import { Reported } from './write-live-constructs.ts'
import { type Losses, lostText } from './write-live-losses.ts'
import { parseRepaired } from './write-readback.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { writtenWidths } from './write-spans.ts'
import { CELL_PIPE } from './write-tables.ts'
import { isLostWhole, type RepairWriter, type ReadbackWriter, type Writer } from './write-state.ts'
import { TableReports } from './write-table-reports.ts'

type TableWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'alignTables' | 'delimitedTables'>

/** What the repair takes from the writer (write.ts), which imports this module. */
interface RepairSteps {
  /** Writes a document of its own, with the facts of its tables. The losses are left to the caller. */
  alone(document: DocumentNode, facts: { nodes: { path: string, sourceFormat: string }[] }): string
  /** Escapes what `source` reads as beside the tree and its reported `losses` (write-live-text.ts). */
  escapeLive(document: DocumentNode, source: string, losses: Losses): string
}

type Content = DocumentNode['children'][number]
type Definition = Extract<Content, { type: 'footnote' | 'link_reference_definition' | 'abbreviation_def' | 'snippet_definition' |
  'citation_definition' }>

const isDefinition = (node: Node): node is Definition => DEFINITION_TYPES.includes(node.type)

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
export function writtenChildren(w: Pick<RepairWriter, 'lost'>, node: Node): Node[] {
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
  /** The nodes with a report. The loss of an added mark is reported at the cell that it belongs to. */
  private readonly reported: ReadonlySet<Node | null>

  constructor(w: TableWriter, document: DocumentNode) {
    this.reported = new Set(w.losses.nodes)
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
      lost ||= w.lost.has(node) || this.reported.has(node)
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

/** The definitions by the first word of their name, so that a part is written with those alone that it can use. */
class WordIndex {
  private readonly definitions: readonly Definition[]
  private readonly byWord = new Map<string, Definition[]>()
  /** The definitions with a name that holds no word. */
  private readonly nameless: Definition[] = []

  constructor(definitions: readonly Definition[]) {
    this.definitions = definitions
    for (const definition of definitions) {
      const [word] = wordsOf('name' in definition ? definition.name : definition.key)
      const known = word === undefined ? this.nameless : this.byWord.get(word)
      if (known !== undefined) known.push(definition)
      else if (word !== undefined) this.byWord.set(word, [definition])
    }
  }

  get isEmpty(): boolean {
    return this.definitions.length === 0
  }

  /** The definitions whose first word stands in `nodes`, or in another one of them. */
  usedIn(nodes: readonly Node[]): Definition[] {
    if (this.definitions.length === 0) return []
    const used = new Set<Definition>()
    const met = new Set<string>()
    const pending: Node[] = [...nodes, ...this.nameless]
    for (const definition of this.nameless) used.add(definition)
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      for (const word of wordsOf(JSON.stringify(node).replaceAll(JSON_ESCAPE, ' '))) {
        if (met.size === met.add(word).size) continue
        for (const definition of this.byWord.get(word) ?? []) {
          if (used.size !== used.add(definition).size) pending.push(definition)
        }
      }
    }
    return this.definitions.filter((definition) => used.has(definition))
  }
}

/** An escape of a JSON string, whose letter is part of no word. */
const JSON_ESCAPE = /\\(?:u[\da-f]{4}|.)/gu

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

export class TableRepair {
  private readonly w: TableWriter
  private readonly extensions: DocumentNode['extensions']
  private readonly steps: RepairSteps
  private readonly forms: CellForms
  /** The forms of a source, whose losses are none of the tree. */
  private readonly readForms = new CellForms(null)
  private readonly reports: TableReports
  private definitions = new WordIndex([])
  private wanted: FormTable[] = []

  constructor(w: TableWriter, extensions: DocumentNode['extensions'], steps: RepairSteps) {
    this.w = w
    this.extensions = extensions
    this.steps = steps
    this.forms = new CellForms(w.lost)
    this.reports = new TableReports(w, this.forms, this.readForms, (node) => writtenChildren(w, node))
  }

  /** `source`, the written `document`, with the rows that now read back. Reports what its tables still lose. */
  repair(document: DocumentNode, source: string): string {
    const { entries } = this.w.losses
    if (entries.length === 0 || entries.some(({ code }) => code === 'writer-refused')) return source
    const written = new WrittenTables(this.w, document)
    if (!written.hasLoss) return source
    this.definitions = new WordIndex(written.definitions)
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
      this.reports.settle(document, this.wanted, read, new Map())
      return source
    }
    const lines = new RowLines(source)
    // The padding of a cell is that of its column.
    const open: Rows<FormRow> = new Map(failed)
    if (this.w.alignTables) for (const at of failed.keys()) open.set(at, new Map(this.wanted[at]?.rows.entries()))
    const rows = this.rewrittenOnce(open, read)
    const [placed, placedTables, kept] = this.placed(lines, source, read, rows)
    const [result, now] = this.escaped(document, placed, placedTables, failed)
    const settled = new Map<number, Set<number>>()
    for (const rows of [failed, kept]) for (const [at, found] of rows) settled.set(at, new Set([...settled.get(at) ?? [], ...found.keys()]))
    this.reports.settle(document, this.wanted, now, settled)
    return result
  }

  /** Names each loss of a table once, after the last report of the write. */
  finish(document: DocumentNode, source: string): void {
    this.reports.finish(document, this.wanted, [
      () => this.tablesOf(source), () => this.tablesOf(this.steps.escapeLive(document, source, this.reportedLosses()))])
  }

  /**
   * `source`, which reads as `now`, as the write ends: where one of the rows `failed` still does not read back, the texts
   * behind it are escaped before a report names them. A row whose reports name all that it loses gets no further one.
   */
  private escaped(document: DocumentNode, source: string, now: FormTable[], failed: Rows<FormRow>): [string, FormTable[]] {
    const open = mapRows(failed, (row, table, index) => {
      const back = now[table]?.rows[index]
      return back !== undefined && (this.holds(row, back) || !this.reports.losesUnnamed(row, back)) ? undefined : row
    })
    if (open.size === 0) return [source, now]
    const escaped = this.steps.escapeLive(document, source, this.reportedLosses())
    const tables = escaped === source ? now : this.tablesOf(escaped)
    return tables.length === now.length ? [escaped, tables] : [source, now]
  }

  private reportedLosses(): Losses {
    const { entries, nodes, steps } = this.w.losses
    const reported = new Reported()
    const texts = entries.flatMap((entry, at) => {
      const node = nodes[at] ?? null
      const step = steps?.get(entry)
      if (node !== null) reported.add(node, step?.slice(1))
      return node === null || (step !== undefined && step !== '/value') ? [] : lostText(node, step === undefined ? null : 'value')
    })
    return { texts, reported }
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
    const source = this.steps.alone(this.documentOf([...tables, ...this.definitions.usedIn(tables)]), { nodes })
    const found = this.tablesOf(source).slice(0, tables.length)
    return { source: new RowLines(source), tables: found.length === tables.length ? found : [] }
  }

  /**
   * `rewritten`, where it gives back more than the first source, `read`, does. Equal rows that are written on their own
   * share one write, and rows that only differ in their words are not tried where the first of them gains nothing.
   */
  private rewrittenOnce(open: Rows<FormRow>, read: readonly FormTable[]): Rows<NewRow> {
    const isShared = this.wanted.map(({ table }) => !this.w.alignTables && !crossesRows(table))
    /** The row that each one shares its lines with, by its key, and the first row of each shape. */
    const first = new Map<string, FormRow>()
    const source = new Map<FormRow, FormRow>()
    const shapes = new Map<string, FormRow>()
    const later: Rows<FormRow> = new Map()
    const waitsFor = new Map<FormRow, FormRow>()
    const tried = mapRows(open, (form, table, index) => {
      if (isShared[table] !== true) return form
      const key = treeKey(form.row)
      const same = first.get(key)
      if (same !== undefined) {
        source.set(form, same)
        return undefined
      }
      first.set(key, form)
      const shape = shapeOf(key)
      const known = shapes.get(shape)
      if (known === undefined) {
        shapes.set(shape, form)
        return form
      }
      waitsFor.set(form, known)
      put(later, table, index, form)
      return undefined
    })
    const written = new Map<FormRow, NewRow>()
    const add = (rows: Rows<FormRow>): void => {
      mapRows(this.better(this.rewritten(rows), read), (row, table, index) => {
        const form = rowAt(rows, table, index)
        if (form !== undefined) written.set(form, row)
      })
    }
    add(tried)
    const waiting = mapRows(later, (form) => written.has(waitsFor.get(form) ?? form) ? form : undefined)
    const templates = new Map([...new Set(waitsFor.values())].map((known) => {
      const row = written.get(known)
      return [known, row === undefined ? undefined : templateOf(row.lines, known)]
    }))
    const alike = this.alike(waiting, (form) => {
      const known = waitsFor.get(form)
      const template = known === undefined ? undefined : templates.get(known)
      return template === undefined ? undefined : withWordsOf(template, form)
    })
    mapRows(alike, (row, table, index) => {
      const form = rowAt(waiting, table, index)
      if (form !== undefined) written.set(form, row)
    })
    add(mapRows(waiting, (form) => written.has(form) ? undefined : form))
    return mapRows(open, (form) => {
      const found = written.get(source.get(form) ?? form)
      return found === undefined ? undefined : { form: { row: form.row, cells: found.form.cells }, lines: found.lines }
    })
  }

  /** Those of `rows` that read back from the lines `linesOf` gives, which are read together instead of written one by one. */
  private alike(rows: Rows<FormRow>, linesOf: (form: FormRow) => string[] | undefined): Rows<NewRow> {
    const found: Rows<NewRow> = new Map()
    // A definition gives single words a meaning.
    if (!this.definitions.isEmpty) return found
    const tried: { table: number, index: number, form: FormRow, lines: string[] }[] = []
    mapRows(rows, (form, table, index) => {
      const lines = linesOf(form)
      if (lines !== undefined) tried.push({ table, index, form, lines })
    })
    if (tried.length === 0) return found
    const tables = this.tablesOf(tried.map(({ lines }) => `${lines.join('\n')}\n`).join('\n'))
    if (tables.length !== tried.length) return found
    tried.forEach(({ table, index, form, lines }, at) => {
      const back = tables[at]?.rows.length === 1 ? tables[at].rows[0] : undefined
      if (back === undefined || !this.holds(form, back) || !this.sameFields(form, back)) return
      put(found, table, index, { form: { row: form.row, cells: back.cells }, lines })
    })
    return found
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
        if (written !== undefined && this.holds(form, back) && this.sameFields(form, back)) {
          put(done, at, index, { form: { row: form.row, cells: back.cells }, lines: written })
        }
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
    // A row that takes the `^` of a row span is written with it.
    const spanned = new Map([...rows.keys()].map((at) => [at, this.spannedRows(at)]))
    mapRows(rows, (form, table, index) => {
      const sources = form.cells.map((items) => cells.get(keyOf(items))?.line)
      const isSpanned = spanned.get(table)?.has(form.row) === true
      if (this.w.alignTables || isSpanned || !isBare(form.row) || sources.some((line) => typeof line !== 'string')) return
      lines.push({ table, index, form, line: `${CELL_PIPE} ${sources.join(` ${CELL_PIPE} `)} ${CELL_PIPE}` })
    })
    const found: Rows<NewRow> = new Map()
    if (lines.length === 0) return found
    const used = this.definitions.usedIn(lines.map(({ form }) => form.row))
    const definitions = used.length === 0 ? '' : this.steps.alone(this.documentOf(used), { nodes: [] })
    const tables = this.tablesOf(`${lines.map(({ line }) => `${line}\n`).join('\n')}\n${definitions}`)
    if (tables.length < lines.length) return found
    lines.forEach(({ table, index, form, line }, at) => {
      const read = tables[at]?.rows.length === 1 ? asRead(form.row, form, tables[at].rows[0]) : undefined
      if (read !== undefined) put(found, table, index, { form: read, lines: [line] })
    })
    return found
  }

  /** The rows of the table `at` that are written with more cells than the tree has. */
  private spannedRows(at: number): ReadonlyMap<TableRowNode, number> {
    const table = this.wanted[at]?.table
    return table === undefined ? new Map<TableRowNode, number>() : writtenWidths(table)
  }

  /** Those of `rows` that give back more than the first source, `read`, does. */
  private better(rows: Rows<NewRow>, read: readonly FormTable[]): Rows<NewRow> {
    return mapRows(rows, (row, table, index) => {
      const wanted = this.wanted[table]?.rows[index]
      const before = read[table]?.rows[index]
      if (wanted === undefined || before === undefined) return undefined
      const { reports } = this
      return this.holds(wanted, row.form) || reports.missing(wanted, row.form).length < reports.missing(wanted, before).length ? row
        : undefined
    })
  }

  /** Whether `read` is the row `wanted`, but for the fields that a report names. */
  private holds(wanted: FormRow, read: FormRow): boolean {
    return wanted.cells.length === read.cells.length && sameRow(read, { row: wanted.row,
      cells: wanted.cells.map((items, at) => this.forms.asRead(items, read.cells[at])) })
  }

  /** Whether the cells of `read` have the fields of `wanted` that a source holds beside the content. */
  private sameFields(wanted: FormRow, read: FormRow): boolean {
    const cells = contentCells(read.row)
    return contentCells(wanted.row).every((cell, at) => {
      const other = cells[at]
      return other === undefined || SOURCE_FIELDS.every((field) => cell[field] === other[field] || this.w.lost.holds(cell, field))
    })
  }

  /** The source with the lines of `rows`, without those of a table that then does not read back as before or as wanted. */
  private placed(lines: RowLines, source: string, read: FormTable[], rows: Rows<NewRow>): [string, FormTable[], Rows<NewRow>] {
    let kept: Rows<NewRow> = new Map([...rows].filter(([at, found]) => read[at] !== undefined && lines.has(read[at], found.keys())))
    for (let round = 0; round < 2 && kept.size > 0; round++) {
      const next = lines.with(read, mapRows(kept, (row) => row.lines))
      const now = this.tablesOf(next)
      const isHeld = ([at, found]: [number, Map<number, NewRow>]): boolean =>
        now.length === read.length && this.holdsRows(at, read[at], now[at], found)
      const holds: Rows<NewRow> = new Map([...kept].filter(isHeld))
      if (holds.size === kept.size) return [next, now, kept]
      kept = holds
    }
    return [source, read, new Map<number, Map<number, NewRow>>()]
  }

  /** Whether `now` holds the new rows `rows` of the table `at`, and each other row as `before` or as the tree does. */
  private holdsRows(at: number, before: FormTable | undefined, now: FormTable | undefined, rows: ReadonlyMap<number, NewRow>): boolean {
    if (before === undefined || now === undefined || before.rows.length !== now.rows.length) return false
    return before.rows.every((row, index) => {
      const next = now.rows[index]
      const added = rows.get(index)
      if (next === undefined) return false
      if (added !== undefined) return sameRow(added.form, next) && this.sameFields(added.form, next)
      const wanted = this.wanted[at]?.rows[index]
      return sameRow(row, next) || (wanted !== undefined && this.holds(wanted, next))
    })
  }
}

/** The row `form` with the cells `read`, the ones that the row takes in left empty; undefined where it has more cells. */
function asRead(row: TableRowNode, form: FormRow, read: FormRow | undefined): FormRow | undefined {
  if (read === undefined || read.cells.length === 0 || read.cells.length > form.cells.length) return undefined
  return { row, cells: form.cells.map((_, at) => read.cells[at] ?? []) }
}

/** The key of a row without the words of its values, which decide nothing about its escapes. The names of its fields stay. */
function shapeOf(key: string): string {
  return key.replaceAll(/"type":"[a-z_]+"|"[a-z_]+":|[\p{L}\p{N}]+/giu, (found) => found.startsWith('"') ? found : 'a')
}

const WORDS = /[\p{L}\p{N}]+/gu

/** What of a word may decide about an escape: where it holds letters and digits, and their case. */
const kindOf = (word: string): string =>
  word.replaceAll(/\p{Lu}+/gu, 'A').replaceAll(/\p{N}+/gu, '0').replaceAll(/[^A0]+/gu, 'a')

const PLAIN_TYPES: ReadonlySet<string> = new Set(['cell_paragraph', 'text', 'code', 'soft_break', 'hard_break'])

const PLAIN_FIELDS: ReadonlySet<string> = new Set(['type', 'value', 'children', 'pos'])

/** The words of `row` and the types of its nodes; undefined where it holds more than words, breaks and code, such as a language. */
function wordsAndShape({ row }: FormRow): { words: string[], shape: string } | undefined {
  if (!isBare(row) || !Object.keys(row).every((field) => PLAIN_FIELDS.has(field))) return undefined
  const words: string[] = []
  const types: string[] = []
  const isPlain = (node: Node): boolean => {
    types.push(node.type)
    if (!PLAIN_TYPES.has(node.type) || !Object.keys(node).every((field) => PLAIN_FIELDS.has(field))) return false
    if (node.type === 'text' || node.type === 'code') pushAll(words, node.value.match(WORDS) ?? [])
    return childNodes(node).every(isPlain)
  }
  const isPlainCell = (cell: Node): boolean => {
    types.push('|')
    return childNodes(cell).every(isPlain)
  }
  return row.children.every(isPlainCell) ? { words, shape: types.join(' ') } : undefined
}

/** The lines of a written row, taken apart at the words of its values. */
interface RowTemplate {
  /** What stands around the words, one more than there are words. */
  between: string[]
  kinds: string[]
  shape: string
}

/** The template of `lines`, written for `form`; undefined where they hold other words than its values, such as a field name. */
function templateOf(lines: readonly string[], form: FormRow): RowTemplate | undefined {
  const own = wordsAndShape(form)
  if (own === undefined) return undefined
  const { words, shape } = own
  const source = lines.join('\n')
  const written = source.match(WORDS) ?? []
  if (written.length !== words.length || written.some((word, at) => word !== words[at])) return undefined
  return { between: source.split(WORDS), kinds: words.map(kindOf), shape }
}

/** The lines of `template` with the words of `form`; undefined where the two rows differ in more than words. */
function withWordsOf({ between, kinds, shape }: RowTemplate, form: FormRow): string[] | undefined {
  const own = wordsAndShape(form)
  if (own?.shape !== shape) return undefined
  if (own.words.length !== kinds.length || own.words.some((word, at) => kindOf(word) !== kinds[at])) return undefined
  return between.map((part, at) => part + (own.words[at] ?? '')).join('').split('\n')
}

const SOURCE_FIELDS: readonly ('header' | 'align' | 'valign')[] = ['header', 'align', 'valign']

const CELL_FIELDS: ReadonlySet<string> = new Set(['type', 'header', 'children', 'pos'])

/** Whether nothing but the content of its cells is written for `row`. */
function isBare(row: TableRowNode): boolean {
  return row.attrs === undefined && row.children.every((cell) => !cell.header && Object.keys(cell).every((field) => CELL_FIELDS.has(field)))
}

