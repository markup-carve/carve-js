// Read supplied layout facts and apply writer escape requests.
import { dropEscapes } from './write-repair-group.ts'
import { nodeAt, type LayoutEntry } from './write.ts'
import { refuseLeafLines } from './write-group-shape.ts'
import { childNodes, pointerToken, titleOf, type DocumentNode, type Node, type TableNode, type TableRowNode, type TextNode } from './ast.ts'
import { contentOrder } from './write-table.ts'
import type { Check } from './write-check.ts'
import type { Wrap } from './layout.ts'
import { isSecondHalf, unitBytes } from './positions.ts'
import { loseUnread, type LayoutWriter, type RepairChoices, type Writer, type WriterFacts } from './write-state.ts'
import type { Asked } from './write-pairs.ts'

interface WrapCursor {
  bytes: number
  at: number
  points: number[]
}

/** Resolve a layout child from an already visited parent when possible. */
function layoutNodeAt(document: DocumentNode, path: string, known: ReadonlyMap<string, Node>): Node | null {
  const index = path.lastIndexOf('/')
  const slot = path.lastIndexOf('/', index - 1)
  const parent = known.get(path.slice(0, slot))
  if (parent === undefined || slot < 0) return nodeAt(document, path)
  const slotName = pointerToken(path.slice(slot + 1, index))
  const indexText = pointerToken(path.slice(index + 1))
  const at = Number(indexText)
  if (!Number.isSafeInteger(at) || at < 0 || String(at) !== indexText) return nodeAt(document, path)
  const children = slotName === 'children' ? childNodes(parent) : slotName === 'title' ? titleOf(parent) : undefined
  return children?.[at] ?? nodeAt(document, path)
}

/** Moves `cursor` to the byte `offset` of `value`. False where no character starts there, or the offset lies behind. */
function seek(cursor: WrapCursor, value: string, offset: number): boolean {
  if (offset < cursor.bytes) return false
  while (cursor.bytes < offset && cursor.at < value.length) cursor.bytes += unitBytes(value, cursor.at++)
  return cursor.bytes === offset && !isSecondHalf(value, cursor.at)
}

/**
 * Whether the wrap at the byte `offset` of the text `node` fits the tree: a place behind the wraps
 * before it, with the joining space before it, or the start of the value (C2-L-021).
 */
function addWrap(cursor: WrapCursor, node: TextNode, offset: number): boolean {
  const value = node.value
  if (!seek(cursor, value, offset)) return false
  const last = cursor.points[cursor.points.length - 1] ?? 0
  const fits = cursor.at === 0 ? cursor.points.length === 0 : cursor.at > last && value[cursor.at - 1] === ' '
  if (fits) cursor.points.push(cursor.at)
  return fits
}

/**
 * C2-L-021: whether the wrap at offset 0 of the node at `path`, which is not text, can mark its start: it stands in the
 * content of `cell`, first, behind text that ends in the joining space or behind a hard break.
 */
function startsFragment(document: DocumentNode, cell: Node, path: string): boolean {
  const cut = path.lastIndexOf('/children/')
  const parent = cut < 0 ? null : nodeAt(document, path.slice(0, cut))
  if (parent === null || parent !== childNodes(cell)[0]) return false
  const at = Number(path.slice(cut + '/children/'.length))
  if (at === 0) return true
  const before = childNodes(parent)[at - 1]
  return before?.type === 'hard_break' || (before?.type === 'text' && before.value.endsWith(' '))
}

/**
 * C2-L-020, C2-L-021: the places in the text nodes of a cell at which its continuation rows
 * start, and the nodes whose start is such a place. C2-L-006: a wrap that names no node of the
 * cell, or a place with no joining space before it, contradicts the tree, and then the cell keeps no wrap.
 */
function readWraps(w: LayoutWriter, facts: Map<Node, WriterFacts>, document: DocumentNode, cell: Node, entry: LayoutEntry,
  known: Map<string, Node>): void {
  const cursors = new Map<TextNode, WrapCursor>()
  const starts = new Set<Node>()
  let path = ''
  let node: Node | null = null
  for (const wrap of contentOrder(entry.wraps ?? [])) {
    // The wraps of one cell mostly name one text node, so its pointer is resolved once.
    if (wrap.path !== path || node === null) {
      node = known.get(wrap.path) ?? layoutNodeAt(document, wrap.path, known)
      if (node !== null) known.set(wrap.path, node)
    }
    path = wrap.path
    if (node === null || !placeWrap(document, cell, node, wrap, cursors, starts)) {
      facts.set(cell, { ...entry, wraps: [] })
      return
    }
  }
  w.wrapPoints ??= new Map()
  for (const [text, cursor] of cursors) w.wrapPoints.set(text, cursor.points)
  w.wrapStarts ??= new Set()
  for (const start of starts) w.wrapStarts.add(start)
}

/** Records one wrap of a cell: a place in a text node, or the start of another node. False where it contradicts the tree. */
function placeWrap(
  document: DocumentNode, cell: Node, node: Node, wrap: Wrap, cursors: Map<TextNode, WrapCursor>, starts: Set<Node>,
): boolean {
  if (node.type !== 'text') {
    if (wrap.offset !== 0 || starts.has(node) || !startsFragment(document, cell, wrap.path)) return false
    starts.add(node)
    return true
  }
  const cursor = cursors.get(node) ?? { bytes: 0, at: 0, points: [] }
  if (!addWrap(cursor, node, wrap.offset)) return false
  cursors.set(node, cursor)
  return true
}

export function readLayout(w: LayoutWriter, facts: Map<Node, WriterFacts>, document: DocumentNode, entries: readonly LayoutEntry[]): void {
  const known = new Map<string, Node>([['', document]])
  for (const entry of entries) {
    const node = layoutNodeAt(document, entry.path, known)
    if (node === null) continue
    known.set(entry.path, node)
    facts.set(node, entry)
    if ((node.type === 'link' || node.type === 'image') && entry.rawRef !== undefined) w.rawReferences.add(node)
    if (entry.wraps !== undefined && entry.wraps.length > 0) readWraps(w, facts, document, node, entry, known)
  }
}

/** C2-B-085: the first definition of a term wins. */
export function readAbbreviations(document: DocumentNode): ReadonlyMap<string, string> {
  const terms = new Map<string, string>()
  for (const child of document.children) {
    if (child.type === 'abbreviation_def' && !terms.has(child.key)) terms.set(child.key, child.expansion)
  }
  return terms
}

/** Adds the escapes `added` to the ascending lists of their text nodes, one merge per node. */
export function addEscapes(w: RepairChoices, added: readonly [TextNode, number][]): void {
  const byNode = new Map<TextNode, number[]>()
  for (const [node, at] of added) {
    const list = byNode.get(node)
    if (list === undefined) byNode.set(node, [at])
    else list.push(at)
  }
  for (const [node, offsets] of byNode) {
    offsets.sort((a, b) => a - b)
    w.escapes.set(node, mergeEscapeOffsets(w.escapes.get(node) ?? [], offsets))
  }
}

export function mergeEscapeOffsets(list: readonly number[], offsets: readonly number[]): number[] {
  const merged: number[] = []
  let i = 0
  for (const at of offsets) {
    while (i < list.length && list[i]! < at) {
      const current = list[i++]!
      if (merged[merged.length - 1] !== current) merged.push(current)
    }
    while (i < list.length && list[i] === at) i++
    if (merged[merged.length - 1] !== at) merged.push(at)
  }
  while (i < list.length) {
    const current = list[i++]!
    if (merged[merged.length - 1] !== current) merged.push(current)
  }
  return merged
}

function ascending(offsets: readonly number[]): boolean {
  for (let at = 1; at < offsets.length; at++) if (offsets[at - 1]! > offsets[at]!) return false
  return true
}

/** C2-W-146: adds the pair escapes `asked` to the ascending lists of their text nodes. */
export function addAsked(w: RepairChoices, asked: Asked): void {
  for (const [node, offsets] of asked) {
    if (!ascending(offsets)) offsets.sort((a, b) => a - b)
    w.escapes.set(node, mergeEscapeOffsets(w.escapes.get(node) ?? [], offsets))
  }
}

/** A form a comparison asked for: the node keeps it whatever stands before it. */
export function setForm(w: RepairChoices, node: Node): void {
  w.glued.delete(node)
  w.forms.set(node, (w.forms.get(node) ?? 0) + 1)
}

/** Takes over what a comparison asked for. Returns false where it asked for no change. */
export function applyChanges(w: Writer, check: Check): boolean {
  // C2-W-091: the escapes are placed in the spelling of the nodes. Where a node first takes its other
  // form, the pass starts again in that spelling, so no escape of the old one stays.
  if (check.forms.some((node) => !w.forms.has(node))) {
    w.escapes.clear()
    w.attempts.clear()
    for (const node of check.forms) setForm(w, node)
    return true
  }
  dropEscapes(w, check.retracted.filter(([node]) => w.escapes.has(node)))
  addEscapes(w, check.escapes)
  for (const node of check.forms) setForm(w, node)
  if (check.escapes.length + check.forms.length + check.retracted.length > 0) return true
  for (const [node] of check.losses) {
    // The document stands for the group it owns here (C2-W-124); walking all its blocks for each group is quadratic.
    if (node.type === 'document' && check.group !== null) for (const block of check.group) refuseLeafLines(w, block, 1)
    else refuseLeafLines(w, node, 0)
  }
  for (const [node, field] of check.losses) loseUnread(w, node, field)
  return false
}

/** C2-L-035: only the supplied sidecar can identify a moved table and its row layout.
 * Index its records on demand, leaving omitted tables and explicit wrap choices alone. */
export class SourceTableRows {
  private readonly entries: readonly LayoutEntry[]
  private index?: Map<number, LayoutEntry[]>

  constructor(entries: readonly LayoutEntry[]) {
    this.entries = entries
  }

  /** Looking up a label must not install row records in a different group. Only the cell
   * borrowing its own source can request the corresponding layout, once per table. */
  match(facts: ReadonlyMap<Node, WriterFacts>, tables: ReadonlyMap<number, TableNode>, origin: number,
    original: () => DocumentNode) {
    const byLeaf = new Map<Node, TableNode>()
    const pending = new Map<TableNode, LayoutEntry[]>()
    for (const [start, table] of tables) {
      if (hasCurrentLayout(facts, table, start + origin)) continue
      this.index ??= this.byStart(original())
      const rows = this.index.get(start + origin)
      if (!rows) continue
      pending.set(table, rows)
      for (const leaf of tableLeaves(table)) byLeaf.set(leaf, table)
    }
    return (w: Writer, parsed: DocumentNode, leaf: Node) => {
      const table = byLeaf.get(leaf)
      if (!table || !w.facts) return
      const rows = pending.get(table)
      if (!rows) return
      pending.delete(table)
      installRows(w, w.facts, parsed, table, rows)
    }
  }

  private byStart(original: DocumentNode): Map<number, LayoutEntry[]> {
    const index = new Map<number, LayoutEntry[]>()
    let prefix = ''
    let rows: LayoutEntry[] | undefined
    for (const entry of this.entries) {
      if (entry.sourceFormat !== undefined && entry.startOffset !== undefined) {
        prefix = entry.path
        // The source tree still has a moved table at its old path. An orphan never identified it.
        const table = nodeAt(original, prefix)
        if (table?.type !== 'table' || table.pos?.startOffset !== entry.startOffset) {
          rows = undefined
          continue
        }
        rows = []
        index.set(entry.startOffset, rows)
      } else if (rows && (entry.continuationLines || entry.wraps) && entry.path.startsWith(prefix + '/')) {
        const row = { ...entry, path: '/children/0' + entry.path.slice(prefix.length) }
        if (row.wraps) row.wraps = row.wraps.map(wrap => ({ ...wrap, path: '/children/0' + wrap.path.slice(prefix.length) }))
        rows.push(row)
      }
    }
    return index
  }
}

/** C2-L-058: an omitted table entry does not invalidate its applicable row and cell facts. */
function hasCurrentLayout(facts: ReadonlyMap<Node, WriterFacts>, table: TableNode, start: number): boolean {
  const entry = facts.get(table)
  if (entry) return entry.startOffset === start
  for (const group of table.children) {
    for (const row of childNodes(group)) {
      if (row.type !== 'table_row') continue
      if ((facts.get(row)?.startOffset ?? -1) >= start ||
        row.children.some(cell => (facts.get(cell)?.startOffset ?? -1) >= start)) return true
    }
  }
  return false
}

function* tableLeaves(table: TableNode): Generator<Node> {
  for (const group of table.children) {
    for (const row of childNodes(group)) {
      if (row.type === 'table_row') for (const cell of row.children) yield* cell.children
    }
  }
}

function installRows(w: Writer, facts: Map<Node, WriterFacts>, parsed: DocumentNode, table: TableNode,
  rows: readonly LayoutEntry[]): void {
  for (const group of table.children) {
    if (group.type === 'comment') continue
    for (const row of group.children) {
      if (row.type === 'table_row') clearRow(w, facts, row)
    }
  }
  readLayout(w, facts, { ...parsed, children: [table] }, rows)
}

function clearRow(w: Writer, facts: Map<Node, WriterFacts>, row: TableRowNode): void {
  facts.delete(row)
  for (const cell of row.children) {
    facts.delete(cell)
    const paragraph = cell.children[0]
    if (!paragraph) continue
    for (const node of childNodes(paragraph)) {
      w.wrapStarts?.delete(node)
      if (node.type === 'text') w.wrapPoints?.delete(node)
    }
  }
}
