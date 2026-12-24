// C2-L-035, C2-W-117: a hard break of a cell is spelled with a continuation row; any other break is written as a space.
import { pushAll } from './arrays.ts'
import { type Inline, forEachSlot, isBreak, isQualifiedExtension, type Node, type TableCellNode } from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'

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

/** Whether a recorded continuation row starts at or inside `node`. */
function startsRow(wraps: Wraps | null, node: Node): boolean {
  return wraps?.wrapStarts?.has(node) === true || (node.type === 'text' && wraps?.wrapPoints?.has(node) === true)
}

/** Whether the line comment `node` ends in a backslash that pairs with the one of a hard break, which then ends no row. */
function pairsBackslash(node: Node | undefined): boolean {
  return node?.type === 'comment' && node.form === 'line' && /(?<!\\)(?:\\\\)*\\$/u.test(node.value)
}

/**
 * C2-W-059: a line comment takes the rest of its row. The hard break that ends the row is reported, and with `joined`,
 * a soft break written as a space, each text between the two at its own value.
 */
function loseCommentedNodes(w: RepairWriter, nodes: readonly Node[], joined: boolean, wraps: Wraps | null): void {
  let commented = false
  let glued = false
  nodes.forEach((node, at) => {
    if (startsRow(wraps, node)) commented = false
    if (node.type === 'comment') commented ||= node.form === 'line'
    else if (!commented) return
    else if (node.type === 'hard_break') {
      lose(w, node, null)
      commented = pairsBackslash(nodes[at - 1])
      glued ||= commented
    } else if ((joined || glued) && node.type === 'text' && node.value !== '') lose(w, node, 'value')
  })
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
