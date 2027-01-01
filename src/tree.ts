import { type Attributes, readAttributeLines } from './ast-attributes.ts'
import { ENTER, EventCursor, SPAN } from './events.ts'
import {
  ATTRIBUTES, CELL, COMMENT, COMMENT_BLOCK, FLAG_ATTRIBUTES, FLAG_CONTINUATION, FLAG_SPAN_LEFT, FLAG_SPAN_UP,
  isLeaf, PARAGRAPH, ROW,
  TABLE,
} from './kinds.ts'
import { bodyPartition, bodyStarts } from './table-bodies.ts'


/**
 * One field layout for every block. A container has `children`, a leaf has `spans` (start, end pairs).
 * `attributes` holds the spans of the attribute lines the block took.
 */
export interface BlockNode {
  kind: number
  start: number
  end: number
  aux: number
  flags: number
  exitFlags: number
  /** The head rows of a table, the columns a cell spans. */
  facts: number
  /** The footer rows of a table, the rows a cell spans. */
  rowFacts: number
  children: BlockNode[] | null
  /** The content of a leaf; for a table row, the text between the pipes of each span mark it merged (C2-A-149). */
  spans: number[] | null
  /** Compact lint-only empty span, materialized if a continuation needs the array. */
  emptySpan?: number
  attributes: number[] | null
  /** C2-B-024: the indexes in `spans` of the lazy comment-only lines of a line block. */
  lazyComments?: number[]
  /** C2-B-256: the indexes in `spans` where a plus ended the comment block open in the body of a line block. */
  plusEnds?: number[]
  /** C2-L-020: for a cell over several columns, the covered column of each pair in `spans`, its own being 0. */
  spanColumns?: number[]
}

/** Notes what a span of `kind` marks in the line block `node`. Returns whether it only marks the place and is no line. */
function isMark(node: BlockNode, kind: number): boolean {
  if (kind === COMMENT_BLOCK) (node.plusEnds ??= []).push(node.spans!.length)
  else if (kind === COMMENT) (node.lazyComments ??= []).push(node.spans!.length)
  return kind === COMMENT_BLOCK
}

/** Builds the block tree from the first `length` ints of an event array. */
export function buildTree(events: Int32Array, length: number, src = '', compact = false): BlockNode {
  const open: BlockNode[] = []
  let root: BlockNode | null = null
  let top: BlockNode | null = null
  for (const event = new EventCursor(events, length); event.more(); event.next()) {
    const type = event.type()
    if (type === SPAN) {
      if (!isMark(top!, event.kind())) appendSpan(top!, event.start(), event.end(), compact)
    } else if (type === ENTER) {
      const node = enterNode(event.kind(), event.flags(), event.start(), event.aux(), top, compact)
      if (top === null) root = node
      else top.children!.push(node)
      open.push(node)
      top = node
    } else {
      const node = open.pop()!
      node.end = event.end()
      setExitFlags(node, event.flags(), compact)
      top = open.length > 0 ? open[open.length - 1]! : null
      exitNode(node, event.aux(), src)
    }
  }
  return root!
}

const COMPACT_CELL_DEFAULTS = { kind: CELL, exitFlags: 0, facts: 1, rowFacts: 1, children: null, attributes: null,
  spans: null }

export function spansOf(node: BlockNode): number[] {
  if (node.spans !== null) return node.spans
  const at = node.emptySpan!
  delete node.emptySpan
  return (node.spans = [at, at])
}

function appendSpan(node: BlockNode, start: number, end: number, compact: boolean): void {
  if (compact && node.kind === CELL && node.spans === null && start === end) {
    node.emptySpan = start
    return
  }
  if (compact && node.kind === CELL && node.spans === null && node.emptySpan === undefined) {
    node.spans = [start, end]
    return
  }
  spansOf(node).push(start, end)
}

function setExitFlags(node: BlockNode, flags: number, compact: boolean): void {
  if (!compact || flags !== 0) node.exitFlags = flags
}

function enterNode(kind: number, flags: number, start: number, aux: number, parent: BlockNode | null,
  compact: boolean): BlockNode {
  if (compact && kind === CELL && (flags & FLAG_ATTRIBUTES) === 0) {
    return Object.assign(Object.create(COMPACT_CELL_DEFAULTS) as BlockNode, { start, end: start, aux, flags })
  }
  const leaf = isLeaf(kind)
  const takes = (flags & FLAG_ATTRIBUTES) !== 0 && kind !== ATTRIBUTES
  return {
    kind, start, end: start, aux, flags, exitFlags: 0, facts: kind === CELL ? 1 : 0, rowFacts: kind === CELL ? 1 : 0,
    children: leaf ? null : [], spans: leaf ? [] : null,
    attributes: takes ? takeAttributes(parent!.children!) : null,
  }
}

/** The aux of a table's exit event is its head rows; the aux of its enter event the footer rows it asks for (C2-B-187). */
function exitNode(node: BlockNode, headRows: number, src: string): void {
  if (node.kind === TABLE) {
    node.facts = headRows
    const rows = resolveTable(node, src)
    // C2-B-187: the footer rows are the last rows of the body.
    node.rowFacts = Math.min(node.aux, rows - node.facts)
  }
  if (node.children !== null) orphanAttributes(node.children)
}

/**
 * Removes the pending attribute lines at the end of `siblings` and returns their spans. Comments
 * between them stay (C2-B-137). An attribute line with the flag merges with the one before it (C2-B-102).
 */
function takeAttributes(siblings: BlockNode[]): number[] {
  let first = siblings.length
  let merges = true
  for (let at = siblings.length - 1; at >= 0 && merges; at--) {
    const sibling = siblings[at]!
    if (sibling.kind === COMMENT) continue
    if (sibling.kind !== ATTRIBUTES) break
    first = at
    merges = (sibling.flags & FLAG_ATTRIBUTES) !== 0
  }
  const spans: number[] = []
  let kept = first
  for (let at = first; at < siblings.length; at++) {
    const sibling = siblings[at]!
    if (sibling.kind === ATTRIBUTES) spans.push(sibling.spans![0]!, sibling.spans![1]!)
    else siblings[kept++] = sibling
  }
  siblings.length = kept
  return spans
}

/** C2-B-092: attribute lines that no block took are one paragraph that holds them as text. */
function mergeOrphanAttribute(children: BlockNode[], kept: number, child: BlockNode): number {
  if (child.kind !== ATTRIBUTES || (child.flags & FLAG_ATTRIBUTES) === 0) return -1
  let previous = kept - 1
  while (previous >= 0 && children[previous]!.kind === COMMENT) previous--
  const before = previous >= 0 ? children[previous]! : null
  if (before === null || before.kind !== PARAGRAPH) return -1
  // C2-B-137, C2-B-138, C2-B-192: comments are invisible to the run of
  // refused attribute lines and become inline children of its paragraph.
  for (let index = previous + 1; index < kept; index++) {
    const comment = children[index]!
    before.spans!.push(comment.spans![0]!, comment.spans![1]!)
  }
  before.spans!.push(child.spans![0]!, child.spans![1]!)
  before.end = child.end
  return previous + 1
}

function orphanAttributes(children: BlockNode[]): void {
  let kept = 0
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    const merged = mergeOrphanAttribute(children, kept, child)
    if (merged >= 0) { kept = merged; continue }
    if (child.kind === ATTRIBUTES) child.kind = PARAGRAPH
    children[kept++] = child
  }
  children.length = kept
}

/**
 * Resolves the span marks of a closed table (C2-B-172, C2-B-183) and joins its continuation rows.
 * A cell that joins another is removed from its row; a mark that joins nothing is the text of its cell (C2-B-173).
 */
function resolveTable(table: BlockNode, src: string): number {
  let rows = 0
  for (const row of table.children!) if (row.kind === ROW && (row.flags & FLAG_CONTINUATION) === 0) rows++
  const attributes = tableAttributes(table, src)
  // C2-B-186, C2-B-187: the block pass counts the head rows, `header-rows` and an empty `body-rows` included.
  const headRows = table.facts
  // C2-B-187: the footer rows are the last rows below the head.
  const footStart = rows - Math.min(table.aux, rows - headRows)
  const bodies = bodyBoundaries(attributes, headRows, footStart)
  const kept: BlockNode[] = []
  let owners: (BlockNode | null)[] = []
  let last: BlockNode | null = null
  let rowIndex = 0
  const pending: number[][] = []
  for (const row of table.children!) {
    if (row.kind === ROW && (row.flags & FLAG_CONTINUATION) !== 0) {
      joinContinuation(row, last!, owners, pending)
      continue
    }
    // A comment line between continuation rows does not end them.
    if (row.kind === ROW) joinPending(owners, pending)
    kept.push(row)
    if (row.kind !== ROW) continue
    // C2-B-174: no span crosses from the head into the body, from one body into the next or from the body into the foot.
    owners = resolveRow(row, rowIndex === headRows || rowIndex === footStart || bodies.has(rowIndex) ? [] : owners)
    last = row
    rowIndex++
  }
  joinPending(owners, pending)
  table.children = kept
  return rowIndex
}

function tableAttributes(table: BlockNode, src: string): Attributes | null {
  return table.attributes === null || table.attributes.length === 0 || src === '' ? null : readAttributeLines(src, table.attributes)
}

/** C2-B-230: the row indexes at which a body of `body-rows` starts. */
function bodyBoundaries(attributes: Attributes | null, headRows: number, footStart: number): Set<number> {
  if (attributes === null) return new Set()
  const partition = bodyPartition(attributes, footStart - headRows)
  return new Set(partition === null ? [] : bodyStarts(partition).map((start) => start + headRows))
}

/**
 * C2-B-184: each fragment of a continuation row joins the cell that covers its column in the row
 * above, after the span marks of that row are resolved; an empty fragment adds nothing.
 * C2-B-176: a fragment past the last column forms a new cell.
 * The fragments of a cell over several columns wait in `pending`, per column, until the rows below the row above end.
 */
function joinContinuation(row: BlockNode, above: BlockNode, owners: (BlockNode | null)[], pending: number[][]): void {
  const fragments = row.children!
  let home = 0
  for (let column = 0; column < fragments.length; column++) {
    const fragment = fragments[column]!
    const fragmentSpans = spansOf(fragment)
    if (column < owners.length && (column === 0 || owners[column - 1] !== owners[column])) home = column
    if (column >= owners.length) {
      above.children!.push(fragment)
      owners.push(fragment)
    } else if (fragmentSpans[0] !== fragmentSpans[1]) {
      const owner = owners[column]!
      if (owner.facts > 1) {
        while (pending.length <= column) pending.push([])
        pending[column]!.push(fragmentSpans[0]!, fragmentSpans[1]!, column - home)
      } else {
        joinSpans(owner, fragmentSpans[0]!, fragmentSpans[1]!)
      }
    }
  }
  above.end = row.end
}

function joinSpans(owner: BlockNode, start: number, end: number, column = -1): void {
  const spans = spansOf(owner)
  // C2-B-184, C2-L-021: the space stands between the text of the cell and the fragment, so an empty cell takes none.
  if (spans.length === 2 && spans[0] === spans[1]) spans.length = 0
  if (column >= 0) (owner.spanColumns ??= new Array<number>(spans.length / 2).fill(0)).push(column)
  spans.push(start, end)
}

/**
 * carve#6691 (PART 9 §5 T6 of 0.1): a cell holds its fragments position by position, its columns in
 * order and the fragments of one column in the order of their rows.
 */
function joinPending(owners: (BlockNode | null)[], pending: number[][]): void {
  for (let column = 0; column < pending.length; column++) {
    const fragments = pending[column]!
    for (let at = 0; at < fragments.length; at += 3) joinSpans(owners[column]!, fragments[at]!, fragments[at + 1]!, fragments[at + 2]!)
  }
  pending.length = 0
}

function markSpan(row: BlockNode, cell: BlockNode): void {
  row.spans ??= []
  row.spans.push(cell.start + 1, cell.end)
}

/**
 * C2-B-172: the number of cells from the `^` at `at` on that join the cell `up` above it: the mark, and below a wider
 * cell the run of `<` cells behind it. 0 where the mark joins nothing, as in a later column of `up` or with another run.
 */
function joinedAbove(cells: readonly BlockNode[], at: number, up: BlockNode, isFirstColumn: boolean): number {
  if (up.facts === 1) return 1
  if (!isFirstColumn) return 0
  let end = at + 1
  while (end < cells.length && ((cells[end]?.flags ?? 0) & FLAG_SPAN_LEFT) !== 0) end++
  return end - at === up.facts ? up.facts : 0
}

/** Resolves one row against the cells that own each column of the row above, and returns its own owners. */
function resolveRow(row: BlockNode, above: (BlockNode | null)[]): (BlockNode | null)[] {
  const owners: (BlockNode | null)[] = []
  const kept: BlockNode[] = []
  let left: BlockNode | null = null
  const cells = row.children!
  for (let at = 0; at < cells.length; at++) {
    const cell = cells[at]!
    const column = owners.length
    const up = above[column] ?? null
    const joined = (cell.flags & FLAG_SPAN_UP) === 0 || up === null ? 0
      : joinedAbove(cells, at, up, column === 0 || above[column - 1] !== up)
    if ((cell.flags & FLAG_SPAN_LEFT) !== 0 && left !== null) {
      left.facts++
      owners.push(left)
      markSpan(row, cell)
    } else if (up !== null && joined > 0) {
      up.rowFacts++
      for (const mark of cells.slice(at, at + joined)) {
        markSpan(row, mark)
        owners.push(up)
      }
      at += joined - 1
      // A cell joined upward has no cell of this row to its left to extend.
      left = null
    } else {
      // C2-B-173: a mark that joins nothing is an ordinary cell, its prefix applied, that holds the mark as text.
      cell.flags &= ~(FLAG_SPAN_LEFT | FLAG_SPAN_UP)
      kept.push(cell)
      owners.push(cell)
      left = cell
    }
  }
  row.children = kept
  return owners
}
