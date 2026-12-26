// C2-W-117: the reports of a write whose table rows are written again (write-table-repair.ts). A report is only taken
// back where the source holds the thing it names again, with its value.
import type { CommentNode, Node, TableCellNode, TableNode, TableRowNode } from './ast.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { type CellForms, type CellItem, type NodeLoss, readAttributes, sameCell, sameField } from './write-cell-forms.ts'
import { contentCells, type FormRow, type FormTable, type Group, isGroup, missingContent, sameRow } from './write-form-tables.ts'
import { isLostWhole, lose, type RepairWriter } from './write-state.ts'

/** The fields that hold the content of a leaf. */
const CONTENT_FIELDS: readonly string[] = ['value', 'href', 'src']

/** The fields of a tag and a mention that can take in the text behind them. */
const NAME_FIELDS: readonly string[] = ['name', 'target']

/** The fields of a table and its parts that can be lost while the part stands in the source. */
const PART_FIELDS: readonly string[] = ['header', 'align', 'valign', 'scope', 'attrs', 'lang', 'dir']

const COMMENT_FIELDS: readonly string[] = ['form', 'value']

type Part = TableNode | Group | TableRowNode | TableCellNode

/** The rows that were written again or did not read back, by table and row index. */
type RowIndexes = ReadonlyMap<number, ReadonlySet<number>>

/** What the forms of the cells leave out, by node: null for the node itself, or its fields. */
type KnownLosses = ReadonlyMap<Node, ReadonlySet<string | null>>

export class TableReports {
  private readonly w: RepairWriter
  private readonly forms: CellForms
  /** The forms of a source, whose losses are none of the tree. */
  private readonly readForms: CellForms
  private readonly childrenOf: (node: Node) => Node[]
  /** The nodes that the source gives back, each with the index of its table. */
  private readonly given = new Map<Node, number>()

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
  settle(wanted: readonly FormTable[], now: readonly FormTable[], changed: RowIndexes): void {
    const known = this.knownLosses()
    const rows = this.withReported(wanted, changed, known)
    if (rows.size === 0 && !wanted.some(({ table }) => this.w.lost.holds(table, 'columns'))) return
    this.forms.intact.clear()
    for (const [at, indexes] of rows) {
      const table = wanted[at]
      const back = now[at]
      if (table !== undefined && back !== undefined) this.addGiven(at, table, back, indexes)
    }
    const columns = new Map(wanted.flatMap(({ table }, at) => sameColumns(table, now[at]?.table) ? [[table, at]] : []))
    const taken = this.takeBack((node, field) => {
      if (field === 'columns') return node.type === 'table' ? columns.get(node) : undefined
      return this.isMissing(node, field) || known.get(node)?.has(field) === true ? undefined : this.given.get(node)
    })
    const hidden = new Set(taken.flatMap(([node, field]) => field === null ? [node] : []))
    for (const at of new Set([...rows.keys(), ...taken.map(([, , table]) => table)])) {
      const back = now[at]
      if (wanted[at] !== undefined && back !== undefined) this.nameParts(wanted[at].table, back.table)
    }
    for (const [at, indexes] of rows) {
      const table = wanted[at]
      if (table !== undefined && !isLostWhole(this.w, table.table)) this.nameRows(table, now[at], indexes, known, hidden)
    }
  }

  /** Whether the source of a node that it gives back lacks the value of the node's `field`. */
  private isMissing(node: Node, field: string | null): boolean {
    if (field === null) return false
    return field === 'value' ? this.forms.uneven.has(node) : this.forms.intact.get(node)?.has(field) !== true
  }

  /** `changed` with the rows of the other reports of a whole node, but of one whose form is without it. */
  private withReported(wanted: readonly FormTable[], changed: RowIndexes, known: KnownLosses): RowIndexes {
    const { lost, losses } = this.w
    if (!losses.nodes.some((node) => node !== null && lost.holds(node, null) && known.get(node)?.has(null) !== true)) return changed
    const rows = new Map<number, ReadonlySet<number>>()
    wanted.forEach((table, at) => {
      const indexes = new Set(changed.get(at))
      table.rows.forEach(({ row }, index) => {
        if (!indexes.has(index) && this.holdsReport(row, known)) indexes.add(index)
      })
      if (indexes.size > 0) rows.set(at, indexes)
    })
    return rows
  }

  private holdsReport(row: TableRowNode, known: KnownLosses): boolean {
    const pending: Node[] = [row]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (this.w.lost.holds(node, null) && known.get(node)?.has(null) !== true) return true
      for (const child of this.childrenOf(node)) pending.push(child)
    }
    return false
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
      if (other === undefined || !holdsPart(child, other, same)) continue
      this.given.set(child, at)
      same.add(child)
    }
    for (const index of indexes) {
      const row = wanted.rows[index]?.row
      if (row !== undefined && same.has(row)) this.given.set(row, at)
    }
    // A line of keys that no table takes gives it attributes.
    const isPlain = table.attrs !== undefined || back.table.attrs === undefined
    const isWhole = isPlain && table.children.length === back.table.children.length && table.children.every((child) => same.has(child))
    if (isWhole && sameCaption(table, back.table)) this.given.set(table, at)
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
    contentCells(form.row).forEach((cell, index) => {
      if (cell.children.length > 1) return
      const items = form.cells[index] ?? []
      const back = read.cells[index]
      if (back === undefined) return
      const pending: Node[] = sameCell(items, back) ? [cell] : givenItems(items, back, (node) => this.w.lost.has(node))
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        this.given.set(node, at)
        for (const child of this.childrenOf(node)) pending.push(child)
      }
    })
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
    for (const [child, other] of pairs(table, back)) {
      if (other === undefined) lose(this.w, child, null)
      else if (child.type === 'comment') {
        if (!isGroup(other)) this.nameFields(child, other)
      } else if (isGroup(other) && !isLostWhole(this.w, child)) this.nameGroupFields(child, other)
    }
  }

  private nameGroupFields(group: Group, back: Group): void {
    this.nameFields(group, back)
    if (group.children.length !== back.children.length) return
    group.children.forEach((row, at) => {
      const other = back.children[at]
      if (row.type !== 'table_row' || other?.type !== 'table_row' || isLostWhole(this.w, row)) return
      this.nameFields(row, other)
      const cells = contentCells(other)
      const own = contentCells(row)
      if (own.length === cells.length) own.forEach((cell, column) => this.nameFields(cell, cells[column]))
    })
  }

  private nameFields(part: Part | CommentNode, back: Part | CommentNode | undefined): void {
    if (back === undefined || isLostWhole(this.w, part) || this.w.lostKeys.has(part)) return
    // A line feed in an attribute has a report of its own.
    const form = part.type === 'comment' || part.attrs === undefined ? part : { ...part, attrs: readAttributes(part.attrs) }
    for (const field of part.type === 'comment' ? COMMENT_FIELDS : PART_FIELDS) {
      if (Object.hasOwn(part, field) && !sameField(form, back, field)) lose(this.w, part, field)
    }
  }

  /** Reports what the rows `indexes` of a table lose in the source, which reads as `back`. */
  private nameRows(wanted: FormTable, back: FormTable | undefined, indexes: ReadonlySet<number>,
    known: KnownLosses, hidden: ReadonlySet<Node>): void {
    const groupOf = new Map<Node, Group>()
    for (const group of wanted.table.children) if (isGroup(group)) for (const row of group.children) groupOf.set(row, group)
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
      for (const field of known.get(node) ?? []) lose(this.w, node, field)
      // The report of a node that stands in the source again also stood for the blanks that its texts lose.
      if (this.forms.cut.has(node) || (isHidden.has(node) && this.forms.uneven.has(node))) lose(this.w, node, 'value')
      for (const child of this.childrenOf(node)) {
        above.set(child, node)
        pending.push(child)
      }
    }
    for (const [node, field] of this.unnamed(wanted, back, above)) if (!this.isLost(node, above)) lose(this.w, node, field)
  }

  /** Whether the row `wanted` loses something in the source, which reads as `back`, that no report names yet. */
  losesUnnamed(wanted: FormRow, back: FormRow): boolean {
    const above = new Map<Node, Node>()
    const pending: Node[] = [wanted.row]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      for (const child of this.childrenOf(node)) {
        above.set(child, node)
        pending.push(child)
      }
    }
    return this.unnamed(wanted, back, above).length > 0
  }

  /** What a row loses beside its reports. `above` holds the parent of each of its nodes. */
  private unnamed(wanted: FormRow, back: FormRow | undefined, above: ReadonlyMap<Node, Node>): NodeLoss[] {
    if (back === undefined || this.isLost(wanted.row, above)) return []
    const cells = contentCells(wanted.row)
    return wanted.cells.flatMap((items, column) => {
      const read = back.cells[column] ?? []
      const cell = cells[column]
      // An empty cell has no content that could be reported in its place.
      if (cell !== undefined && items.length === 0 && back.cells[column] === undefined) {
        return this.isLost(cell, above) ? [] : [[cell, null]]
      }
      if (cell === undefined || isLostWhole(this.w, cell) || sameCell(this.forms.asRead(items, read), read)) return []
      const missing = missingContent(this.forms, this.readForms, items, read, (node) => this.w.lost.has(node))
      // A cell that takes in more than its content does not read back itself. A reported name stands for the text it takes in.
      const isNamed = items.some(({ from }) => from.some((node) => NAME_FIELDS.some((field) => this.w.lost.holds(node, field))))
      if (missing.length === 0 && !isNamed) missing.push([cell.children[0] ?? cell, null])
      return missing.filter(([node]) => !this.isLost(node, above))
    })
  }

  /** Whether a report names `node`, the field of its content, or a node of its row that it stands in. */
  private isLost(node: Node, above: ReadonlyMap<Node, Node>): boolean {
    if (isLostWhole(this.w, node) || CONTENT_FIELDS.some((field) => this.w.lost.holds(node, field))) return true
    for (let at = above.get(node); at !== undefined; at = above.get(at)) if (isLostWhole(this.w, at)) return true
    return false
  }
}

/** The nodes of `items` that `back`, the rest of a cell, holds as they are. Of equal ones, one that `isNamed` comes last. */
function givenItems(items: readonly CellItem[], back: readonly CellItem[], isNamed: (node: Node) => boolean): Node[] {
  const left = new Map<string, number>()
  for (const { node } of back) left.set(treeKey(node), (left.get(treeKey(node)) ?? 0) + 1)
  const named = (item: CellItem): boolean => item.from.some(isNamed)
  return [...items.filter((item) => !named(item)), ...items.filter(named)].flatMap(({ node, from }) => {
    const key = treeKey(node)
    const count = left.get(key) ?? 0
    left.set(key, count - 1)
    return count > 0 ? from : []
  })
}

/** Whether `back` is the comment `part`, or a group with its rows, of which the source gives back `same`. */
function holdsPart(part: TablePart, back: TablePart, same: ReadonlySet<Node>): boolean {
  if (!isGroup(part) || !isGroup(back)) return treesEqual(part, back)
  return part.children.length === back.children.length && part.children.every((row) => same.has(row))
}

function sameCaption({ caption }: TableNode, { caption: other }: TableNode): boolean {
  return caption === undefined || other === undefined ? caption === other : treesEqual(caption, other)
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
