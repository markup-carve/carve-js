// C2-W-117: the reports of a write whose table rows are written again (write-table-repair.ts). A report is only taken
// back where the source holds the thing it names again, with its value.
import {
  type CommentNode, type DocumentNode, type Inline, type InlineParent, isInlineParent, type Node, type TableCellNode, type TableNode,
  type TableRowNode,
} from './ast.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { pushAll } from './arrays.ts'
import {
  type CellForms, type CellItem, type NodeLoss, readAttributes, sameCell, sameField, splitsClass,
} from './write-cell-forms.ts'
import {
  contentCells, contentPlaces, type FormRow, type FormTable, type Group, isGroup, missingContent, missingInside, sameRow, sameWrapper,
} from './write-form-tables.ts'
import { type CellSpan, type RowLayout, lostColumnMarks, rowLayouts } from './write-spans.ts'
import { isLostWhole, lose, loseToComments, type RepairWriter } from './write-state.ts'

/** The fields that hold the content of a leaf. */
const CONTENT_FIELDS: readonly string[] = ['value', 'href', 'src']

/** The places of the reports that can stand for the loss of another node. */
const WHOLE_FIELDS: readonly (string | null)[] = [null, 'value']

/** The fields of a tag and a mention that can take in the text behind them. */
const NAME_FIELDS: readonly string[] = ['name', 'target']

/** The fields of a table and its parts that can be lost while the part stands in the source. */
const PART_FIELDS: readonly string[] = ['header', 'align', 'valign', 'scope', 'attrs', 'lang', 'dir']

const COMMENT_FIELDS: readonly string[] = ['form', 'value', 'attrs', 'lang', 'dir']

const PARAGRAPH_FIELDS: readonly string[] = ['attrs', 'lang', 'dir']

type Part = TableNode | Group | TableRowNode | TableCellNode

/** The rows that were written again or did not read back, by table and row index. */
type RowIndexes = ReadonlyMap<number, ReadonlySet<number>>

/** What the forms of the cells leave out, by node: null for the node itself, or its fields. */
type KnownLosses = ReadonlyMap<Node, ReadonlySet<string | null>>

/** The fields whose report names a lost row span, and undefined for a whole cell. */
const SPAN_STEPS: ReadonlySet<string | undefined> = new Set([undefined, '/rowspan'])

const KEEPS_FIELDS: ReadonlySet<string> = new Set(['table_cell', 'text', 'non_breaking_space'])

export class TableReports {
  private readonly w: RepairWriter
  private readonly forms: CellForms
  /** The forms of a source, whose losses are none of the tree. */
  private readonly readForms: CellForms
  private readonly childrenOf: (node: Node) => Node[]
  /** The nodes that the source gives back, each with the index of its table. */
  private readonly given = new Map<Node, number>()
  /** The cells with a report, each with the index of its table and its cell in the source. */
  private readonly cells = new Map<Node, { readonly at: number, readonly back: TableCellNode }>()
  /** The nodes with a report of a field that are reported as a whole after it. */
  private readonly lostLater = new Set<Node>()
  /** The cells with a report of their own or of their row span, and those with one of their own. */
  private spans: ReadonlySet<Node | null> = new Set()
  private named: ReadonlySet<Node | null> = new Set()
  /** The tables with comments in front that leave them in the source; true where a report named the whole table. */
  private readonly split = new Map<TableNode, boolean>()

  constructor(w: RepairWriter, forms: CellForms, readForms: CellForms, childrenOf: (node: Node) => Node[]) {
    this.w = w
    this.forms = forms
    this.readForms = readForms
    this.childrenOf = childrenOf
  }

  /** What of `wanted` the row `read` does not hold. */
  missing(wanted: FormRow, read: FormRow): NodeLoss[] {
    return wanted.cells.flatMap((items, at) => missingContent(this.forms, this.readForms, items, read.cells[at] ?? [],
      (node) => this.w.lost.has(node)))
  }

  /**
   * Takes back the reports of what the source, which reads as `now`, gives back of the tables `wanted`, and names what it
   * loses beside that: a report can stand for the loss of another node.
   */
  settle(document: DocumentNode, wanted: readonly FormTable[], now: readonly FormTable[], changed: RowIndexes): void {
    this.splitTables(wanted, now)
    this.settleCaptions(document, wanted, now)
    const known = this.knownLosses()
    const rows = this.withUncompared(wanted, now, this.withReported(wanted, this.withComments(wanted, now, changed), known))
    // The compare of a write ends at a table with other columns or a lost field, and an empty group has no line of its own.
    const uneven = wanted.flatMap(({ table }, at) =>
      this.w.lost.holds(table, 'columns') || table.children.some((child) => isGroup(child) && child.children.length === 0) ? [at] : [])
    if (rows.size === 0 && uneven.length === 0) return
    this.forms.intact.clear()
    for (const [at, indexes] of rows) {
      const table = wanted[at]
      const back = now[at]
      if (table !== undefined && back !== undefined) this.addGiven(at, table, back, indexes)
    }
    // Where a row left the table, the report of the columns can be the only one of that loss.
    const columns = new Map(wanted.flatMap(({ table, rows: own }, at) =>
      own.length === now[at]?.rows.length && sameColumns(table, now[at].table) ? [[table, at]] : []))
    const groupOf = groupsIn(uneven, wanted, now)
    const outside = this.outsideRows(document)
    const taken = this.takeBack((node, field) => {
      if (outside.has(node)) return undefined
      if (field === 'columns') return node.type === 'table' ? columns.get(node) : undefined
      const group = field === null ? undefined : groupOf(node, field)
      if (group !== undefined) return group
      const cell = this.cells.get(node)
      // The source gives a cut count back as it is written, and not as the tree supplies it (C2-W-145).
      if (field === 'colspan' && this.w.spanCuts?.has(node) === true) return undefined
      if (cell !== undefined && field !== null && sameField(node, cell.back, field)) return cell.at
      return this.isMissing(node, field) || known.get(node)?.has(field) === true ? undefined : this.given.get(node)
    })
    const hidden = new Set(taken.flatMap(([node, field]) => field === null ? [node] : []))
    const tables = new Set([...rows.keys(), ...taken.map(([, , table]) => table), ...uneven])
    for (const at of tables) {
      const back = now[at]
      if (wanted[at] !== undefined && back !== undefined) this.nameParts(wanted[at].table, back.table)
    }
    for (const [at, indexes] of rows) {
      const table = wanted[at]
      if (table !== undefined && !isLostWhole(this.w, table.table)) this.nameRows(table, now[at], indexes, known, hidden)
    }
    this.nameLostSpans(wanted, now, tables)
    // The loss of a node takes in those of its fields.
    if (this.lostLater.size > 0) this.takeBack((node, field) => field !== null && this.lostLater.has(node) ? 0 : undefined)
  }

  /** Takes back the report of a table whose first comments leave it in the source, so that each loss in it gets its own. */
  private splitTables(wanted: readonly FormTable[], now: readonly FormTable[]): void {
    wanted.forEach(({ table, rows }, at) => {
      const back = now[at]
      if (back === undefined || !leavesTable(table, back.table) || rows.length === 0 || rows.length !== back.rows.length) return
      this.split.set(table, this.split.get(table) === true || isLostWhole(this.w, table))
    })
    if (this.split.size === 0) return
    this.takeBack((node, field) => field === null && node.type === 'table' && this.split.has(node) ? 0 : undefined)
    wanted.forEach(({ table }, at) => {
      if (this.split.has(table) && !sameColumns(table, now[at]?.table)) lose(this.w, table, 'columns')
    })
  }

  /** The last step of a write, which has reported the breaks and blanks of its cells by now. */
  finish(document: DocumentNode, wanted: readonly FormTable[], reads: readonly (() => readonly FormTable[])[]): void {
    if (wanted.length === 0) return
    this.nameInFront(document, wanted, reads)
    // The loss of a node takes in those of its fields. A cell reports content that moved, and a text or a no-break space
    // hosts no field at all.
    const { entries, nodes } = this.w.losses
    const lost = new Set(nodes.filter((_, at) => entries[at]?.code === 'structure-unspellable'))
    this.takeBack((node, field) => field !== null && lost.has(node) && !KEEPS_FIELDS.has(node.type) ? 0 : undefined)
  }

  /**
   * A comment in front of a table is reported beside another loss in it; on its own, the report of the whole table stands
   * for it. `reads` gives the tables of the source, and then those of the source with the escapes that its texts still get.
   */
  private nameInFront(document: DocumentNode, wanted: readonly FormTable[], reads: readonly (() => readonly FormTable[])[]): void {
    if (this.split.size === 0) return
    if ([...this.split.keys()].some(({ caption }) => caption !== undefined)) this.nameLostCaptions(document, wanted, reads)
    const lossy = new Set(this.w.losses.nodes)
    const hidden = new Set<Node>()
    const later: (() => void)[] = []
    const covered = this.coveredTables(document)
    for (const [table, wasWhole] of this.split) {
      if (covered.has(table)) {
        for (const child of table.children) hidden.add(child)
        continue
      }
      const comments = table.children.slice(0, table.children.findIndex(isGroup)).filter((node) => node.type === 'comment')
      const inFront = new Set<Node>(comments)
      const isAlone = !this.holdsReport(table, (node) => lossy.has(node) && !inFront.has(node))
      if (isAlone && !wasWhole) continue
      for (const comment of comments) hidden.add(comment)
      later.push(() => {
        if (isAlone) loseToComments(this.w, table, comments)
        else for (const comment of comments) lose(this.w, comment, null)
      })
    }
    this.takeBack((node) => hidden.has(node) ? 0 : undefined)
    for (const report of later) report()
  }

  /** The tables of `document` in a node that is reported as a whole, whose report stands for those of their parts. */
  private coveredTables(document: DocumentNode): Set<Node> {
    const covered = new Set<Node>()
    const pending: [Node, boolean][] = [[document, false]]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const [node, isCovered] = next
      if (isCovered && node.type === 'table') covered.add(node)
      const isLost = isCovered || isLostWhole(this.w, node)
      for (const child of this.childrenOf(node)) pending.push([child, isLost])
    }
    return covered
  }

  /** Names the content that the captions of split tables lose in the source. A text that an escape keeps is no loss. */
  private nameLostCaptions(document: DocumentNode, wanted: readonly FormTable[],
    [read, ...later]: readonly (() => readonly FormTable[])[]): void {
    const now = read?.() ?? []
    const changed = wanted.length === now.length ? this.changedCaptions(wanted, now) : []
    if (changed.length === 0) return
    if (later.length > 0) {
      this.nameLostCaptions(document, wanted, later)
      return
    }
    const gone: Node[] = []
    for (const [own, back] of changed) {
      const above = this.parentsIn(own)
      const items = this.readForms.cell(own.children)
      const read = this.readForms.cell(back.children)
      const missing = missingContent(this.readForms, this.readForms, items, read, (node) => this.w.lost.has(node))
      const fields = PARAGRAPH_FIELDS.flatMap((field): NodeLoss[] => sameField(own, back, field) ? [] : [[own, field]])
      for (const [node, field] of [...fields, ...missing, ...lostEdges(own, back)]) {
        if (this.isLost(node, field, above)) continue
        lose(this.w, node, field)
        if (field === null) pushAll(gone, this.childrenOf(node))
      }
    }
    this.dropBelow(document, gone)
  }

  /** Takes back the reports of the nodes `gone` and those in them, whose loss a report above them names. */
  private dropBelow(document: DocumentNode, gone: readonly Node[]): void {
    if (gone.length === 0) return
    const below = new Set(gone)
    for (const node of below) for (const child of this.childrenOf(node)) below.add(child)
    if (!this.w.losses.nodes.some((node) => node !== null && below.has(node))) return
    const repeated = this.repeatedIn(document)
    this.takeBack((node) => below.has(node) && !repeated.has(node) ? 0 : undefined)
  }

  /** The captions of split tables that do not read back, each with what the source holds. */
  private changedCaptions(wanted: readonly FormTable[], now: readonly FormTable[]): [own: InlineParent, back: InlineParent][] {
    return wanted.flatMap(({ table }, at) => {
      const [own, ...others] = table.caption?.children ?? []
      const back = now[at]?.table.caption?.children[0]
      if (!this.split.has(table) || own === undefined || back === undefined || others.length > 0) return []
      return isInlineParent(own) && isInlineParent(back) && !treesEqual(own, back) ? [[own, back]] : []
    })
  }

  /** Takes back the report of a form in a caption that stands in the source, but for losses that have reports of their own. */
  private settleCaptions(document: DocumentNode, wanted: readonly FormTable[], now: readonly FormTable[]): void {
    wanted.forEach(({ table }, at) => {
      const [own, ...others] = table.caption?.children ?? []
      const back = now[at]?.table.caption?.children[0]
      if (own === undefined || back === undefined || others.length > 0) return
      if (this.holdsReport(own, (node) => isLostWhole(this.w, node))) this.addForm(at, own, back)
    })
    if (this.given.size === 0) return
    // The form of a caption is without the nodes that no source holds.
    const dropped = new Set(this.readForms.losses.map(([node]) => node))
    const repeated = this.repeatedIn(document)
    const isUnclear = (node: Node): boolean => dropped.has(node) || repeated.has(node) || (node.type === 'text' && node.value === '')
    const isHidden = (node: Node): boolean => isUnclear(node) && !this.w.lost.has(node)
    const isGiven = (node: Node): boolean => !isUnclear(node) && !this.holdsReport(node, isHidden)
    this.takeBack((node, field) => field === null && isGiven(node) ? this.given.get(node) : undefined)
    this.given.clear()
  }

  /** Whether the source of a node that it gives back lacks the value of the node's `field`. */
  private isMissing(node: Node, field: string | null): boolean {
    if (field === null) return false
    if (node.type === 'text' && node.value === '') return true
    return field === 'value' ? this.forms.cut.has(node) : this.forms.intact.get(node)?.has(field) !== true
  }

  /**
   * `changed` with all rows of a table whose first comment is no part of it in the source. The report of a loss in one of
   * its cells hides that one.
   */
  private withComments(wanted: readonly FormTable[], now: readonly FormTable[], changed: RowIndexes): RowIndexes {
    const rows = new Map(changed)
    wanted.forEach(({ table, rows: own }, at) => {
      const back = now[at]?.table
      if (back === undefined || !leavesTable(table, back) || isLostWhole(this.w, table)) return
      rows.set(at, new Set(own.keys()))
    })
    return rows
  }

  /** `changed` with the rows of the other reports of a whole node, but of one whose form is without it. */
  private withReported(wanted: readonly FormTable[], changed: RowIndexes, known: KnownLosses): RowIndexes {
    const { lost, losses } = this.w
    const isUnknown = (node: Node): boolean => WHOLE_FIELDS.some((field) => lost.holds(node, field) && known.get(node)?.has(field) !== true)
    if (!losses.nodes.some((node) => node !== null && isUnknown(node))) return changed
    const rows = new Map<number, ReadonlySet<number>>()
    wanted.forEach((table, at) => {
      const indexes = new Set(changed.get(at))
      table.rows.forEach(({ row }, index) => {
        if (!indexes.has(index) && this.holdsReport(row, isUnknown)) indexes.add(index)
      })
      this.addWhole(table, indexes, isUnknown)
      if (indexes.size > 0) rows.set(at, indexes)
    })
    return rows
  }

  /** `changed` with all rows of a table whose columns are reported and stand in the source: the write compared none of them. */
  private withUncompared(wanted: readonly FormTable[], now: readonly FormTable[], changed: RowIndexes): RowIndexes {
    const rows = new Map(changed)
    wanted.forEach(({ table, rows: own }, at) => {
      const back = now[at]
      if (own.length === 0 || own.length !== back?.rows.length || !this.w.lost.holds(table, 'columns')) return
      if (sameColumns(table, back.table)) rows.set(at, new Set(own.keys()))
    })
    return rows
  }

  /** Adds to `indexes` the other rows of a group that is reported as a whole beside a loss in one of its rows. */
  private addWhole({ table, rows }: FormTable, indexes: Set<number>, isWhole: (node: Node) => boolean): void {
    if (indexes.size === 0) return
    const groupOf = groupsOf(table)
    const groups = new Set([...indexes].map((index) => rows[index] === undefined ? undefined : groupOf.get(rows[index].row)))
    rows.forEach(({ row }, index) => {
      const group = groupOf.get(row)
      if (group !== undefined && groups.has(group) && isWhole(group)) indexes.add(index)
    })
  }

  private holdsReport(part: Node, isReported: (node: Node) => boolean): boolean {
    const pending: Node[] = [part]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isReported(node)) return true
      for (const child of this.childrenOf(node)) pending.push(child)
    }
    return false
  }

  /** The nodes that stand more than once in `document`. A source can hold one of the places and not the other. */
  private repeatedIn(document: DocumentNode): Set<Node> {
    const seen = new Set<Node>()
    const repeated = new Set<Node>()
    const pending: Node[] = [document]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (seen.has(node)) repeated.add(node)
      seen.add(node)
      for (const child of this.childrenOf(node)) pending.push(child)
    }
    return repeated
  }

  /** The nodes of `document` that stand outside of the rows of its tables. A report of one can be for that place. */
  private outsideRows(document: DocumentNode): Set<Node> {
    const found = new Set<Node>()
    const pending: Node[] = [document]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (node.type === 'table') {
        if (node.caption !== undefined) pending.push(node.caption)
        continue
      }
      found.add(node)
      for (const child of this.childrenOf(node)) pending.push(child)
    }
    return found
  }

  private knownLosses(): Map<Node, Set<string | null>> {
    const known = new Map<Node, Set<string | null>>()
    for (const [node, field] of this.forms.losses) {
      const fields = known.get(node)
      if (fields === undefined) known.set(node, new Set([field]))
      else fields.add(field)
    }
    return known
  }

  /** Notes what of a table and its rows `indexes` stands in the source, down to the content of the cells. */
  private addGiven(at: number, wanted: FormTable, back: FormTable, indexes: ReadonlySet<number>): void {
    if (wanted.rows.length !== back.rows.length) return
    const same = this.addRows(at, wanted, back, indexes)
    const { table } = wanted
    for (const [child, other] of pairs(table, back.table)) {
      if (other === undefined) continue
      if (holdsPart(child, other, same)) same.add(child)
      if (same.has(child) || namesRows(wanted, child, other, indexes)) this.given.set(child, at)
    }
    wanted.rows.forEach(({ row }, index) => {
      if (indexes.has(index) && same.has(row)) this.given.set(row, at)
    })
    if (holdsTable(table, back.table, same)) this.given.set(table, at)
  }

  /** Notes what stands in the source of the rows `indexes`, and returns all rows that read back. */
  private addRows(at: number, wanted: FormTable, back: FormTable, indexes: ReadonlySet<number>): Set<Node> {
    const same = new Set<Node>()
    for (const [index, { row, cells }] of wanted.rows.entries()) {
      const read = back.rows[index]
      if (read === undefined) continue
      const form = { row, cells: cells.map((items, cell) => this.forms.asRead(items, read.cells[cell])) }
      if (indexes.has(index)) this.addCells(at, form, read)
      if (sameRow(form, read)) same.add(row)
    }
    return same
  }

  private addCells(at: number, form: FormRow, read: FormRow): void {
    this.addColumnMarks(at, form.row, read.row)
    const cells = contentCells(read.row)
    contentCells(form.row).forEach((cell, index) => {
      const other = cells[index]
      if (other !== undefined && this.w.lost.has(cell)) this.cells.set(cell, { at, back: other })
      if (cell.children.length > 1) return
      const items = form.cells[index] ?? []
      const back = read.cells[index]
      if (back === undefined) return
      if (sameCell(items, back)) this.addNodes(at, [cell])
      else this.addItems(at, items, back)
    })
  }

  /** Notes the `<` marks with a report that stand at their place in the source. */
  private addColumnMarks(at: number, row: TableRowNode, read: TableRowNode): void {
    if (row.children.length !== read.children.length) return
    row.children.forEach((cell, index) => {
      const back = read.children[index]
      if (cell.span === 'colspan' && back?.span === 'colspan' && this.w.lost.has(cell)) this.cells.set(cell, { at, back })
    })
  }

  private addNodes(at: number, nodes: readonly Node[]): void {
    const pending = [...nodes]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      this.given.set(node, at)
      for (const child of this.childrenOf(node)) pending.push(child)
    }
  }

  /** Notes the nodes of `items` that `back`, the rest of a cell or a form, holds, and those inside of a form it holds in part. */
  private addItems(at: number, items: readonly CellItem[], back: readonly CellItem[]): void {
    const isNamed = (node: Node): boolean => this.w.lost.has(node)
    const [given, open, left] = splitItems(items, back, isNamed)
    this.addNodes(at, given)
    for (const { node, from } of open) {
      const same = left.findIndex((other) => sameWrapper(this.forms, node, other))
      const [other] = same < 0 ? [] : left.splice(same, 1)
      if (other !== undefined) for (const source of from) this.addForm(at, source, other)
    }
  }

  /** Notes what the source holds of the content of the form `node` in `back`, and the form itself where reports name the rest. */
  private addForm(at: number, node: Node, back: Node): void {
    if (!isInlineParent(node) || !isInlineParent(back)) return
    const missing = missingInside(this.forms, this.readForms, node, back, (each) => this.w.lost.has(each))
    if (missing.every(([each, field]) => each !== node && this.w.lost.holds(each, field))) this.given.set(node, at)
    this.addItems(at, this.readForms.cell(node.children), this.readForms.cell(back.children))
  }

  /** Takes back each report that `tableOf` gives the index of a table for, and returns them. */
  private takeBack(tableOf: (node: Node, field: string | null) => number | undefined): [Node, string | null, number][] {
    const { losses, lost } = this.w
    const taken: [Node, string | null, number][] = []
    const stays = losses.entries.map((entry, at) => {
      const node = losses.nodes[at] ?? null
      const field = losses.steps?.get(entry)?.slice(1) ?? null
      const table = node === null ? undefined : tableOf(node, field)
      if (node === null || table === undefined) return true
      lost.drop(node, field)
      taken.push([node, field, table])
      return false
    })
    if (taken.length > 0) {
      losses.entries = losses.entries.filter((_, at) => stays[at])
      losses.nodes = losses.nodes.filter((_, at) => stays[at])
    }
    return taken
  }

  /** Reports the parts of `table` that its source `back` does not hold, and the fields that a part lost. */
  private nameParts(table: TableNode, back: TableNode): void {
    if (isLostWhole(this.w, table)) return
    this.nameFields(table, back)
    if (table.caption !== undefined && back.caption === undefined) lose(this.w, table.caption, null)
    if (leavesTable(table, back)) this.nameCaption(table.caption)
    for (const [child, other] of pairs(table, back)) {
      if (other === undefined) lose(this.w, child, null)
      else if (child.type === 'comment') {
        if (!isGroup(other)) this.nameFields(child, other)
      } else if (isGroup(other) && !isLostWhole(this.w, child)) this.nameGroupFields(child, other)
    }
  }

  /**
   * Reports the fields that no source of the caption `own` holds. The report of the whole table for its first comment hid
   * them. The writer has yet to escape the caption, so what else its source lacks here has no report.
   */
  private nameCaption(caption: TableNode['caption']): void {
    for (const own of caption?.children ?? []) {
      const above = this.parentsIn(own)
      const { losses } = this.readForms
      const start = losses.length
      if (isInlineParent(own)) this.readForms.cell(own.children)
      // A caption holds the breaks and the line feeds that the form of a cell is without.
      const unwritten = losses.slice(start).filter(([, field]) => field !== null && field !== 'value')
      const zeros = [...above.keys()].filter(holdsZero).map((node): NodeLoss => [node, 'value'])
      for (const [node, field] of [...unwritten, ...zeros]) if (!this.isLost(node, field, above)) lose(this.w, node, field)
    }
  }

  private nameGroupFields(group: Group, back: Group): void {
    this.nameFields(group, back)
    if (!holdsRows(group, back)) return
    const others = rowsOf(back)
    rowsOf(group).forEach((row, at) => {
      const other = others[at]
      if (other === undefined || isLostWhole(this.w, row)) return
      this.nameFields(row, other)
      const cells = contentCells(other)
      const own = contentCells(row)
      // A row without cells reads as one with an empty cell.
      if (own.length === 0 && cells.length > 0) lose(this.w, row, null)
      if (own.length === cells.length) own.forEach((cell, column) => this.nameFields(cell, cells[column]))
    })
  }

  /** Reports the spans that the source loses of the tables at `tables`, once the loss of each whole cell has a report. */
  private nameLostSpans(wanted: readonly FormTable[], now: readonly FormTable[], tables: ReadonlySet<number>): void {
    const { losses } = this.w
    const nodesAt = (steps: ReadonlySet<string | undefined>): ReadonlySet<Node | null> => new Set(losses.nodes.filter((_, at) => {
      const entry = losses.entries[at]
      return entry !== undefined && steps.has(losses.steps?.get(entry))
    }))
    this.spans = nodesAt(SPAN_STEPS)
    this.named = nodesAt(new Set([undefined]))
    for (const at of tables) if (wanted[at] !== undefined && now[at] !== undefined) this.nameSpans(wanted[at], now[at])
  }

  /** Reports the spans of `wanted` that its source `back` holds less rows or columns of. */
  private nameSpans({ table, rows }: FormTable, back: FormTable): void {
    if (isLostWhole(this.w, table) || rows.length !== back.rows.length) return
    rowLayouts(table).forEach((layout, index) => {
      const { group, rowSpans, columnSpans } = layout
      const part = table.children[group]
      const [own, read] = [rows[index], back.rows[index]]
      if (rowSpans.length + columnSpans.length === 0 || own === undefined || read === undefined) return
      if (isLostWhole(this.w, own.row) || (part !== undefined && isLostWhole(this.w, part))) return
      const cells = contentCells(read.row)
      const places = contentPlaces(own.row)
      const columns = readColumns(own, read)
      for (const span of rowSpans) this.nameSpan(rows, index, span, cells[columns[places.indexOf(span.at)] ?? -1]?.rowspan ?? 1)
      this.nameColumnSpans(own.row, layout, read.row)
    })
  }

  /**
   * Reports the row span `marks` of the cell at `at` in the row `index`, of which the source holds `kept` rows: at the
   * marks it lost, or at the count where the tree holds no marks.
   */
  private nameSpan(rows: readonly FormRow[], index: number, { at, marks }: CellSpan, kept: number): void {
    const { lost } = this.w
    const cell = rows[index]?.row.children[at]
    if (cell === undefined || marks.length < kept || lost.holds(cell, 'rowspan') || this.spans.has(cell)) return
    marks.slice(kept - 1).forEach((place, step) => {
      const row = rows[index + kept + step]?.row
      const mark = place === undefined ? undefined : row?.children[place]
      if (mark === undefined) lose(this.w, cell, 'rowspan')
      else if (row !== undefined && !lost.has(mark) && !isLostWhole(this.w, row)) lose(this.w, mark, 'span')
    })
  }

  /** Reports the marks of the column spans of `row` that `read` lost, or the count of a cell without them. */
  private nameColumnSpans(row: TableRowNode, layout: RowLayout, read: TableRowNode): void {
    for (const { at, place } of lostColumnMarks(layout, read)) {
      const cell = row.children[at]
      const mark = place === undefined ? undefined : row.children[place]
      if (cell === undefined || this.named.has(cell)) continue
      if (mark === undefined) lose(this.w, cell, 'colspan')
      else if (!this.w.lost.has(mark)) lose(this.w, mark, 'span')
    }
  }

  private nameFields(part: Part | CommentNode, back: Part | CommentNode | undefined): void {
    if (back === undefined || isLostWhole(this.w, part) || this.w.lostKeys.has(part)) return
    // A line feed in an attribute has a report of its own.
    const form = part.type === 'comment' || part.attrs === undefined ? part : { ...part, attrs: readAttributes(part.attrs) }
    for (const field of part.type === 'comment' ? COMMENT_FIELDS : PART_FIELDS) {
      const isSame = sameField(form, back, field) && !(field === 'attrs' && splitsClass(part))
      if (Object.hasOwn(part, field) && !isSame) lose(this.w, part, field)
    }
  }

  /** Reports what the rows `indexes` of a table lose in the source, which reads as `back`. */
  private nameRows(wanted: FormTable, back: FormTable | undefined, indexes: ReadonlySet<number>,
    known: KnownLosses, hidden: ReadonlySet<Node>): void {
    const groupOf = groupsOf(wanted.table)
    for (const index of indexes) {
      const row = wanted.rows[index]
      const group = row === undefined ? undefined : groupOf.get(row.row)
      if (row === undefined || group === undefined || isLostWhole(this.w, group)) continue
      const isHidden = hidden.has(wanted.table) || hidden.has(group)
      this.nameRow(row, back?.rows[index], known, isHidden ? new Set([row.row]) : hidden)
    }
  }

  private nameRow(wanted: FormRow, back: FormRow | undefined, known: KnownLosses,
    hidden: ReadonlySet<Node>): void {
    const above = new Map<Node, Node>()
    const isHidden = new Set<Node>()
    const pending: Node[] = [wanted.row]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const parent = above.get(node)
      if (hidden.has(node) || (parent !== undefined && isHidden.has(parent))) isHidden.add(node)
      this.loseKnown(node, known)
      for (const child of this.childrenOf(node)) {
        above.set(child, node)
        pending.push(child)
      }
    }
    if (this.given.has(wanted.row)) return
    for (const [node, field] of this.unnamed(wanted, back, above)) {
      if (this.isLost(node, field, above)) continue
      if (field === null && this.w.lost.has(node)) this.lostLater.add(node)
      lose(this.w, node, field)
    }
  }

  private loseKnown(node: Node, known: KnownLosses): void {
    for (const field of known.get(node) ?? []) lose(this.w, node, field)
    // The report of a node that stands in the source again also stood for the blanks that its texts lose.
    if (this.forms.cut.has(node)) lose(this.w, node, 'value')
  }

  /** Whether the row `wanted` loses something in the source, which reads as `back`, that no report names yet. */
  losesUnnamed(wanted: FormRow, back: FormRow): boolean {
    return this.unnamed(wanted, back, this.parentsIn(wanted.row), false).length > 0
  }

  /** The parent of each node in `root`. */
  private parentsIn(root: Node): Map<Node, Node> {
    const above = new Map<Node, Node>()
    const pending: Node[] = [root]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      for (const child of this.childrenOf(node)) {
        above.set(child, node)
        pending.push(child)
      }
    }
    return above
  }

  /**
   * What a row loses beside its reports. `above` holds the parent of each of its nodes. Before the `last` compare an escape
   * can still keep a cell from taking in the next one.
   */
  private unnamed(wanted: FormRow, back: FormRow | undefined, above: ReadonlyMap<Node, Node>, last = true): NodeLoss[] {
    if (back === undefined || this.isLost(wanted.row, null, above)) return []
    const cells = contentCells(wanted.row)
    return wanted.cells.flatMap((items, column) => {
      const read = back.cells[column] ?? []
      const cell = cells[column]
      // An empty cell has no content that could be reported in its place.
      if (cell !== undefined && items.length === 0 && back.cells[column] === undefined) {
        return this.isLost(cell, null, above) ? [] : [[cell, null]]
      }
      if (cell === undefined || isLostWhole(this.w, cell) || sameCell(this.forms.asRead(items, read), read)) return []
      const missing = missingContent(this.forms, this.readForms, items, read, (node) => this.w.lost.has(node))
      // A cell that takes in more than its content does not read back itself. The report of another cell that stands in it,
      // or of a name, stands for the text it takes in.
      const isNamed = (last && back.cells.length < cells.length) ||
        items.some(({ from }) => from.some((node) => NAME_FIELDS.some((field) => this.w.lost.holds(node, field))))
      if (missing.length === 0 && !isNamed) missing.push([cell.children[0] ?? cell, null])
      return missing.filter(([node, field]) => !this.isLost(node, field, above))
    })
  }

  /** Whether a report names the loss `field` of `node`, or a node of its row that it stands in. */
  private isLost(node: Node, field: string | null, above: ReadonlyMap<Node, Node>): boolean {
    if (isLostWhole(this.w, node)) return true
    // A text or an autolink is no more than its content.
    const isContent = field !== null || node.type === 'text' || node.type === 'autolink'
    if (isContent && CONTENT_FIELDS.some((each) => this.w.lost.holds(node, each))) return true
    for (let at = above.get(node); at !== undefined; at = above.get(at)) if (isLostWhole(this.w, at)) return true
    return false
  }
}

/**
 * The nodes of `items` that `back`, the rest of a cell, holds as they are, the other items, and the rest of `back`. Of
 * equal ones, one that `isNamed` comes last.
 */
function splitItems(items: readonly CellItem[], back: readonly CellItem[],
  isNamed: (node: Node) => boolean): [given: Node[], open: CellItem[], left: Inline[]] {
  const nodes = new Map<string, Inline[]>()
  for (const { node } of [...back].reverse()) {
    const same = nodes.get(treeKey(node))
    if (same === undefined) nodes.set(treeKey(node), [node])
    else same.push(node)
  }
  const named = (item: CellItem): boolean => item.from.some(isNamed)
  const given: Node[] = []
  const open: CellItem[] = []
  for (const item of [...items.filter((each) => !named(each)), ...items.filter(named)]) {
    if (nodes.get(treeKey(item.node))?.pop() === undefined) open.push(item)
    else given.push(...item.from)
  }
  return [given, open, [...nodes.values()].flat()]
}

/**
 * The place in the source `read` of each content cell of `own`. Where cells were joined, the ones in front of and behind
 * them are those that read back, and the first of the others is the joined cell.
 */
function readColumns(own: FormRow, read: FormRow): (number | undefined)[] {
  const joined = own.cells.length - read.cells.length
  const isRead = (cell: number, at: number): boolean => sameCell(own.cells[cell] ?? [], read.cells[at] ?? [])
  let first = 0
  if (joined > 0) while (first < read.cells.length && isRead(first, first)) first++
  return own.cells.map((_, at) => {
    if (joined <= 0 || at <= first) return at
    return at - joined > first ? at - joined : undefined
  })
}

function groupsOf(table: TableNode): Map<Node, Group> {
  const groups = new Map<Node, Group>()
  for (const group of table.children) if (isGroup(group)) for (const row of group.children) groups.set(row, group)
  return groups
}

/** The rows of a group. The source of one also holds the comments between its rows and the next group. */
const rowsOf = (group: Group): TableRowNode[] => group.children.filter((child) => child.type === 'table_row')

const holdsRows = (group: Group, back: TablePart): boolean => isGroup(back) && rowsOf(group).length === rowsOf(back).length

/** Whether the source holds each row of the group `part` as `back`, and all of them are among `indexes`, whose losses are named. */
function namesRows({ rows }: FormTable, part: TablePart, back: TablePart, indexes: ReadonlySet<number>): boolean {
  if (!isGroup(part) || !holdsRows(part, back)) return false
  const own = new Set<Node>(part.children)
  return rows.every(({ row }, index) => !own.has(row) || indexes.has(index))
}

/** Whether `back` is the comment `part`, or a group with its rows, of which the source gives back `same`. */
function holdsPart(part: TablePart, back: TablePart, same: ReadonlySet<Node>): boolean {
  if (!isGroup(part) || !isGroup(back)) return treesEqual(part, back)
  return part.children.length === back.children.length && part.children.every((row) => same.has(row))
}

/** Whether `node` is a text with a NUL, which reads as another character. */
const holdsZero = (node: Node): boolean => node.type === 'text' && node.value.includes('\0')

/** Whether the first comment of `table` is no part of it in the source `back`. */
const leavesTable = (table: TableNode, back: TableNode): boolean =>
  table.children[0]?.type === 'comment' && back.children[0] !== undefined && back.children[0].type !== 'comment'

/** Whether the source gives back `table` as `back`, where `same` are the parts of it that it holds. */
function holdsTable(table: TableNode, back: TableNode, same: ReadonlySet<Node>): boolean {
  // A line of keys that no table takes gives it attributes.
  const isPlain = table.attrs !== undefined || back.attrs === undefined
  return isPlain && table.children.length === back.children.length && table.children.every((child) => same.has(child)) &&
    sameCaption(table, back)
}

function sameCaption({ caption }: TableNode, { caption: other }: TableNode): boolean {
  return caption === undefined || other === undefined ? caption === other : treesEqual(caption, other)
}

/** The soft breaks at the edges of the caption `own`, where its source `back` holds none. */
function lostEdges(own: InlineParent, back: InlineParent): NodeLoss[] {
  return [
    ...back.children[0]?.type === 'soft_break' ? [] : leadingBreaks(own.children),
    ...back.children.at(-1)?.type === 'soft_break' ? [] : leadingBreaks([...own.children].reverse())]
}

/** The soft breaks in front of the first of `nodes` that is no blank. */
function leadingBreaks(nodes: readonly Inline[]): NodeLoss[] {
  const end = nodes.findIndex((node) => node.type !== 'soft_break' && !(node.type === 'text' && /^[ \t]*$/u.test(node.value)))
  return nodes.slice(0, end < 0 ? nodes.length : end).flatMap((node): NodeLoss[] => node.type === 'soft_break' ? [[node, null]] : [])
}

type TablePart = Group | CommentNode

/** For each of `parts`, the number of comments from it on up to the next group. */
function commentRuns(parts: readonly TablePart[]): number[] {
  const runs: number[] = []
  let run = 0
  for (const part of [...parts].reverse()) {
    run = isGroup(part) ? 0 : run + 1
    runs.push(run)
  }
  return runs.reverse()
}

/** An empty group stands for no line of the source, so it is none with rows. */
const kindOf = (part: TablePart): string => isGroup(part) ? `${part.type} ${part.children.length === 0}` : part.type

/** Each group and comment of `table` with the one that its source `back` holds for it, in the same order. */
function pairs(table: TableNode, back: TableNode): [TablePart, TablePart | undefined][] {
  const own = commentRuns(table.children)
  const read = commentRuns(back.children)
  const groups = groupPlaces(back.children)
  let next = 0
  return table.children.map((child, index) => {
    if (isGroup(child)) {
      const places = groups.get(kindOf(child)) ?? []
      while ((places.at(-1) ?? next) < next) places.pop()
      next = places.at(-1) ?? next
    }
    const other = back.children[next]
    if (other === undefined || kindOf(child) !== kindOf(other)) return [child, undefined]
    // Where the source holds less comments between two groups, one with another value is a missing one.
    if (!isGroup(child) && (own[index] ?? 0) > (read[next] ?? 0) && !treesEqual(child, other)) return [child, undefined]
    next++
    return [child, other]
  })
}

/**
 * For a field that the source gives back at a group of the tables `places`, the index of its table. The compare pairs the
 * parts of a table by place, and a comment that the source lacks moves the groups behind it.
 */
function groupsIn(places: readonly number[], wanted: readonly FormTable[],
  now: readonly FormTable[]): (node: Node, field: string) => number | undefined {
  const groups = new Map<Node, { readonly at: number, readonly back: Node }>()
  for (const at of places) {
    const [own, back] = [wanted[at]?.table, now[at]?.table]
    if (own === undefined || back === undefined) continue
    for (const [part, other] of pairs(own, back)) if (isGroup(part) && other !== undefined) groups.set(part, { at, back: other })
  }
  return (node, field) => {
    const group = groups.get(node)
    return group !== undefined && sameField(node, group.back, field) ? group.at : undefined
  }
}

/** The places of the groups of `parts` by their kind, the last one first. */
function groupPlaces(parts: readonly TablePart[]): Map<string, number[]> {
  const places = new Map<string, number[]>()
  for (const [at, part] of [...parts.entries()].reverse()) {
    if (!isGroup(part)) continue
    const same = places.get(kindOf(part))
    if (same === undefined) places.set(kindOf(part), [at])
    else same.push(at)
  }
  return places
}

function sameColumns(table: TableNode, back: TableNode | undefined): boolean {
  const columns = back?.columns ?? []
  return table.columns.length === columns.length &&
    columns.every((column, index) => treesEqual(column, table.columns[index] ?? table))
}
