// C2-L-035, C2-W-117: a hard break of a cell is spelled with a continuation row; any other break is written as a space.
import { pushAll } from './arrays.ts'
import { type Inline, forEachSlot, isBreak, isQualifiedExtension, type Node, type TableCellNode } from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import { CODE_MARK } from './write-tables.ts'

type Wraps = Pick<Writer, 'wrapStarts' | 'wrapPoints'>

/**
 * Reports each break in `cell` that does not read back: a soft break, and a hard break inside a form that no row crosses.
 * The marks around any other hard break are split (write-cell-marks.ts). `wraps` has the recorded rows that are kept.
 */
export function loseCellBreaks(w: RepairWriter, cell: TableCellNode, wraps: Wraps | null): void {
  const block = cell.children[0]
  if (block?.type !== 'cell_paragraph' || block.children.every((node) => node.type === 'text')) return
  const lost = unspelledBreaks(w, block.children, false)
  loseCommentedNodes(w, block.children, lost.some((node) => node.type === 'soft_break'), wraps)
  for (const node of lost) lose(w, node, null)
}

function unspelledBreaks(w: RepairWriter, nodes: readonly Node[], held: boolean): Node[] {
  const lost: Node[] = []
  for (const node of nodes) {
    if (isBreak(node)) {
      if (held || node.type === 'soft_break') lost.push(node)
    } else if (node.type === 'ruby') {
      for (const pair of node.pairs) {
        pushAll(lost, unspelledBreaks(w, pair.base, held))
        pushAll(lost, unspelledBreaks(w, pair.annotation, true))
      }
    } else pushAll(lost, unspelledBreaks(w, writtenInlines(w, node), held || !isUnmarked(node)))
  }
  return lost
}

/** C2-A-175: whether the content of `node` is written with no mark around it. */
function isUnmarked(node: Node): boolean {
  return node.type === 'small_caps' || isQualifiedExtension(node)
}

/**
 * A node of a cell in written order. `nested`: it stands in a form written without a mark. `held`: no row crosses it.
 * Null stands for the parenthesis that ends an annotation.
 */
type Written = { readonly node: Node; readonly nested: boolean; readonly held: boolean } | null

/** `nodes` in written order, with the content in place of each form that is written without a mark. */
function writtenOrder(w: RepairWriter, nodes: readonly Node[], nested = false, held = false): Written[] {
  const out: Written[] = []
  for (const node of nodes) {
    if (node.type === 'ruby') {
      for (const pair of node.pairs) {
        pushAll(out, writtenOrder(w, pair.base, true, held))
        pushAll(out, writtenOrder(w, pair.annotation, true, true))
        out.push(null)
      }
    } else if (isUnmarked(node)) pushAll(out, writtenOrder(w, writtenInlines(w, node), true, held))
    else out.push({ node, nested, held })
  }
  return out
}

/** The first offset in `node` at which a recorded continuation row starts. A node that is no text has only its start. */
function rowStart(wraps: Wraps | null, node: Node): number | undefined {
  if (wraps?.wrapStarts?.has(node) === true) return 0
  return node.type === 'text' ? wraps?.wrapPoints?.get(node)?.[0] : undefined
}

/** Whether the line comment `node` ends in a backslash that pairs with the one of a hard break, which then ends no row. */
function pairsBackslash(node: Node | undefined): boolean {
  return node?.type === 'comment' && node.form === 'line' && /(?<!\\)(?:\\\\)*\\$/u.test(node.value)
}

/** Whether the row of a line comment holds a part of the text `value`, in which a recorded row starts at `start`. */
function commentTakes(value: string, start: number | undefined): boolean {
  // C2-L-021: the space in front of a row that starts inside the text is the line end.
  return start === undefined ? value !== '' : start > 1
}

/** Whether a raw source with a backtick, which takes no escape, stands in `node`. */
function holdsRawBacktick(w: RepairWriter, node: Node): boolean {
  if (node.type === 'citation_group') return node.raw.includes(CODE_MARK)
  return writtenInlines(w, node).some((child) => holdsRawBacktick(w, child))
}

/**
 * C2-W-059: a line comment takes the rest of its row. The hard break that ends the row is reported, and with `joined`,
 * a soft break written as a space, each text between the two at its own value.
 */
class CommentedRow {
  private readonly w: RepairWriter
  private reportsTexts: boolean
  private commented = false
  /** A raw source with a backtick stands before: a code span may take the percent signs, so nested nodes are left out. */
  private unsure = false

  constructor(w: RepairWriter, joined: boolean) {
    this.w = w
    this.reportsTexts = joined
  }

  /** Adds the node behind `previous`. The first recorded row in it starts at `start`. */
  add(written: NonNullable<Written>, previous: Node | undefined, start: number | undefined): void {
    const { node, nested } = written
    if (start === 0) this.commented = false
    this.unsure ||= holdsRawBacktick(this.w, node)
    if (node.type === 'comment') this.commented ||= node.form === 'line' && !(nested && this.unsure)
    else if (this.commented) this.take(written, previous, start)
    if (start !== undefined && start > 0) this.commented = false
  }

  private take({ node, nested, held }: NonNullable<Written>, previous: Node | undefined, start: number | undefined): void {
    const reports = !(nested && this.unsure)
    if (node.type === 'hard_break' && !held) {
      if (reports) lose(this.w, node, null)
      this.commented = pairsBackslash(previous)
      this.reportsTexts ||= this.commented
    } else if (node.type === 'text' && reports && this.reportsTexts && commentTakes(node.value, start)) {
      lose(this.w, node, 'value')
    }
  }
}

function loseCommentedNodes(w: RepairWriter, nodes: readonly Node[], joined: boolean, wraps: Wraps | null): void {
  const row = new CommentedRow(w, joined)
  let previous: Node | undefined
  for (const written of writtenOrder(w, nodes)) {
    if (written !== null) row.add(written, previous, rowStart(wraps, written.node))
    previous = written?.node
  }
}

/** The inline nodes below `node` that are written: an extension with a source writes that in place of its content. */
function writtenInlines(w: RepairWriter, node: Node): readonly Inline[] {
  const written: Inline[] = []
  const fallback = isQualifiedExtension(node)
  if (fallback && !w.lost.has(node)) return written
  forEachSlot(node, (children, step) => {
    if (!fallback || step === 'fallback') for (const child of children) written.push(child as Inline)
  })
  return written
}
