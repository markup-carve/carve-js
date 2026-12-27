// C2-L-035, C2-W-117: a hard break of a cell is spelled with a continuation row; any other break is written as a space.
import { pushAll } from './arrays.ts'
import { type Inline, forEachSlot, isBreak, isQualifiedExtension, type Node, type TableCellNode } from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import { isSpanMark } from './write-tables.ts'

export type Wraps = Pick<Writer, 'wrapStarts' | 'wrapPoints'>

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

/**
 * `nodes` in written order, with the content in place of each form that is written without a mark. Such a form stands
 * before its content where a recorded row starts at it.
 */
function writtenOrder(w: RepairWriter, nodes: readonly Node[], wraps: Wraps | null, nested = false, held = false): Written[] {
  const out: Written[] = []
  for (const node of nodes) {
    const flat = node.type === 'ruby' || isUnmarked(node)
    if (flat && rowStart(wraps, node) !== undefined) out.push({ node, nested, held })
    if (node.type === 'ruby') {
      for (const pair of node.pairs) {
        pushAll(out, writtenOrder(w, pair.base, wraps, true, held))
        pushAll(out, writtenOrder(w, pair.annotation, wraps, true, true))
        out.push(null)
      }
    } else if (flat) pushAll(out, writtenOrder(w, writtenInlines(w, node), wraps, true, held))
    else out.push({ node, nested, held })
  }
  return out
}

/** The first offset in `node` at which a recorded continuation row starts. A node that is no text has only its start. */
export function rowStart(wraps: Wraps | null, node: Node): number | undefined {
  if (wraps?.wrapStarts?.has(node) === true) return 0
  return node.type === 'text' ? wraps?.wrapPoints?.get(node)?.[0] : undefined
}

/** Whether a break may stand in `nodes`: false only where none does. */
export function mayHoldBreak(nodes: readonly Node[]): boolean {
  for (const node of nodes) {
    if (node.type === 'text') continue
    if (isBreak(node) || node.type === 'ruby' || node.type === 'inline_extension') return true
    if ('children' in node && mayHoldBreak(node.children)) return true
  }
  return false
}

/** Whether the line comment `node` ends in a backslash that pairs with the one of a hard break, which then ends no row. */
function pairsBackslash(node: Node | undefined): boolean {
  return node?.type === 'comment' && node.form === 'line' && endsInBreak(node.value)
}

/** Whether the row of a line comment holds a part of the text `value`, in which a recorded row starts at `start`. */
function commentTakes(value: string, start: number | undefined): boolean {
  // C2-L-021: the space in front of a row that starts inside the text is the line end.
  return start === undefined ? value !== '' : start > 1
}

/**
 * Whether `node` writes a character without an escape that may open a form, which then takes the percent signs behind
 * it: a raw source, or a text that is `nested` in a form written without a mark.
 */
function mayOpenForm(w: RepairWriter, node: Node, nested: boolean): boolean {
  if (node.type === 'citation_group') return true
  if (node.type === 'text') return nested && /[^\p{L}\p{N}\s]/u.test(node.value)
  return writtenInlines(w, node).some((child) => mayOpenForm(w, child, nested))
}

/**
 * C2-W-059: a line comment takes the rest of its row. The hard break that ends the row is reported, and with `joined`,
 * a soft break written as a space, each text between the two at its own value.
 */
class CommentedRow {
  private readonly w: RepairWriter
  private reportsTexts: boolean
  private commented = false
  /** A form that takes the percent signs may be open, so nested nodes are left out. */
  private unsure = false

  constructor(w: RepairWriter, joined: boolean) {
    this.w = w
    this.reportsTexts = joined
  }

  /** Adds the node behind `previous`. The first recorded row in it starts at `start`. */
  add(written: NonNullable<Written>, previous: Node | undefined, start: number | undefined): void {
    const { node, nested } = written
    if (start === 0) this.commented = false
    this.unsure ||= mayOpenForm(this.w, node, nested)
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
  for (const written of writtenOrder(w, nodes, wraps)) {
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

/** Whether a written part ends in the backslash of a hard break. */
function endsInBreak(part: string): boolean {
  return /(?<!\\)(?:\\\\)*\\$/u.test(part)
}

/**
 * The number of rows that the hard breaks of `nodes` start without a record: a recorded row can start behind a break, and
 * the last break ends the cell.
 */
function addedRows(w: RepairWriter, nodes: readonly Node[], wraps: Wraps): number {
  const written = writtenOrder(w, nodes, wraps)
  let added = 0
  for (let at = 0; at < written.length; at++) {
    const entry = written[at]
    if (entry?.node.type !== 'hard_break' || entry.held) continue
    const next = written[at + 1]
    if (at + 1 < written.length && (next === null || next === undefined || rowStart(wraps, next.node) !== 0)) added++
  }
  return added
}

/**
 * C2-W-059: whether an edit only added hard breaks to a cell whose recorded rows end its line comments. A record that
 * contradicts its row, with `below` continuation rows, holds no row (C2-L-006).
 */
export function keepsCommentRows(w: RepairWriter & Wraps & Pick<Writer, 'facts'>, cell: TableCellNode, parts: readonly string[],
  below: number): boolean {
  const wraps = w.facts?.get(cell)?.wraps
  if (!wraps?.length) return false
  if (wraps.some((wrap, at) => (wrap.row ?? 0) !== 0 || (wrap.col ?? 0) !== 0 || wrap.line > below ||
    wrap.line <= (at === 0 ? 0 : wraps[at - 1]!.line))) return false
  const block = cell.children[0]
  if (block?.type !== 'cell_paragraph' || !block.children.some((node) => node.type === 'comment' && node.form === 'line')) return false
  return parts.length - 1 === wraps.length + addedRows(w, block.children, w)
}

/** C2-W-063: a first line that is only a mark, with or without the space of a break, takes the escape. */
export function textMark(line: string): string {
  return isSpanMark(line.trim()) ? line.replace(/[<^]/u, '\\$&') : line
}

/**
 * C2-L-035, C2-I-102: `parts` with a space between two of them, but a new line behind a part that ends in a hard break.
 * C2-W-067: a cell of soft breaks alone is an empty cell, so its breaks leave no space.
 */
export function brokenLines(parts: readonly string[]): string[] {
  if (parts.every((part) => part === '')) return ['']
  const out: string[] = []
  let line: string[] = []
  // The spaces that start a fragment are padding of the cell, and the text that holds them is reported.
  const fragment = (): string => out.length === 0 ? textMark(line.join(' ')) : line.join(' ').replace(/^[ \t]+/u, '')
  parts.forEach((part, at) => {
    line.push(part)
    if (at === parts.length - 1 || !endsInBreak(part)) return
    out.push(fragment())
    line = []
  })
  const last = fragment()
  // Without content behind it the break ends the cell.
  if (out.length > 0 && last === '') out[out.length - 1] += ' '
  else out.push(last)
  return out
}
