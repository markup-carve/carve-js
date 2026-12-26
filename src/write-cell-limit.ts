// C2-L-035: the source of a row must not grow with its breaks times its columns, so past a number of empty cells the
// breaks that would start continuation rows are written as spaces.
import { pushAll } from './arrays.ts'
import { isInlineParent, isQualifiedExtension, type Node, type TableNode, type TableRowNode } from './ast.ts'
import { mayHoldBreak, rowStart, type Wraps } from './write-cell-breaks.ts'
import { MARKS } from './write-cell-marks.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { writtenWidths } from './write-spans.ts'

/** The empty cells that the generated continuation rows of one row may hold. */
const EMPTY_CELLS = 10_000

/** A hard break by its place in the tree. */
interface Place {
  readonly list: Node[]
  readonly at: number
}

/**
 * Where the walk stands: in the row itself, in small caps, which write no mark, in a mark that a break splits, or in a
 * form whose marks no break splits: a fallback, or a ruby in small caps.
 */
type Host = 'row' | 'caps' | 'mark' | 'whole'

/** The hard breaks of one cell that start a continuation row no record holds. */
class RowBreaks {
  readonly found: Place[] = []
  /** The last break, until content behind it shows that it starts a row. */
  private open: Place | null = null
  private readonly wraps: Wraps

  constructor(wraps: Wraps) {
    this.wraps = wraps
  }

  read(list: Node[], host: Host): void {
    list.forEach((node, at) => {
      if (rowStart(this.wraps, node) === 0) this.open = null
      if (node.type === 'hard_break') {
        this.close()
        this.open = { list, at }
      } else if (!this.enter(node, host) && holdsContent(node)) this.close()
    })
  }

  /** Reads the content of a form that a break can stand in. False for any other node. */
  private enter(node: Node, host: Host): boolean {
    if (omittedPair(node)) return true
    if (node.type === 'small_caps') {
      this.read(node.children, host === 'row' ? 'caps' : host)
      return true
    }
    if (host !== 'whole' && MARKS.has(node.type) && isInlineParent(node)) {
      this.read(node.children, 'mark')
      return true
    }
    if (host === 'mark') return false
    if (node.type === 'ruby') {
      for (const pair of node.pairs) {
        this.read(pair.base, host === 'caps' ? 'whole' : host)
        // The parentheses around the annotation are content.
        this.close()
      }
      return true
    }
    if (node.type !== 'inline_extension' || !isQualifiedExtension(node) || !writesFallback(node)) return false
    this.read(node.fallback ?? node.children, 'whole')
    return true
  }

  private close(): void {
    if (this.open !== null) this.found.push(this.open)
    this.open = null
  }
}

/** C2-L-035: an empty text, a text of only spaces and tabs, and a soft break are no content behind a break. */
function holdsContent(node: Node): boolean {
  if (node.type === 'soft_break') return false
  return node.type !== 'text' || node.attrs !== undefined || !/^[ \t]*$/u.test(node.value)
}

function cellBreaks(wraps: Wraps, row: TableRowNode, broken: Set<Node>): Place[][] | null {
  let cells: Place[][] | null = null
  for (const cell of row.children) {
    const block = cell.children[0]
    if (cell.children.length !== 1 || block?.type !== 'cell_paragraph' || !mayHoldBreak(block.children)) continue
    broken.add(cell)
    const breaks = new RowBreaks(wraps)
    breaks.read(block.children, 'row')
    if (breaks.found.length > 0) (cells ??= []).push(breaks.found)
  }
  return cells
}

/** The number of empty cells in the rows that the breaks of `cells` start, in a row of `width` columns. */
function emptyCells(cells: readonly Place[][], width: number): number {
  let rows = 0
  let filled = 0
  for (const breaks of cells) {
    rows = Math.max(rows, breaks.length)
    filled += breaks.length
  }
  return rows * width - filled
}

/**
 * The breaks of each row of `table` whose generated continuation rows would hold too many empty cells. Each cell that may
 * hold a break is put into `broken`.
 */
export function breaksPastLimit(wraps: Wraps, table: TableNode, broken: Set<Node>): Place[] {
  const past: Place[] = []
  let widths: ReadonlyMap<TableRowNode, number> | undefined
  for (const group of table.children) {
    for (const row of group.type === 'comment' ? [] : group.children) {
      const cells = row.type === 'table_row' ? cellBreaks(wraps, row, broken) : null
      if (row.type !== 'table_row' || cells === null) continue
      widths ??= writtenWidths(table)
      if (emptyCells(cells, widths.get(row) ?? row.children.length) > EMPTY_CELLS) pushAll(past, cells.flat())
    }
  }
  return past
}
