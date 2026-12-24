// C2-I-102, C2-W-117: a row of a pipe table is one line, so a break in a cell is written as a space and does not read back.
import { type Inline, forEachSlot, isBreak, isQualifiedExtension, type Node, type TableCellNode } from './ast.ts'
import { contentLength, endingHardBreak } from './write-leaf-end.ts'
import { lose, type RepairWriter } from './write-state.ts'

/** Reports each break in `cell`, which has no continuation rows, but a hard break at its end, which reads back. */
export function loseCellBreaks(w: RepairWriter, cell: TableCellNode): void {
  const block = cell.children[0]
  if (block?.type !== 'cell_paragraph') return
  const kept = keptBreak(block.children)
  loseCommentedTexts(w, block.children)
  const pending: Node[] = [...block.children]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBreak(node)) {
      if (node !== kept) lose(w, node, null)
    } else for (const child of writtenInlines(w, node)) pending.push(child)
  }
}

/** The hard break at the end of `nodes`, also of the small caps there, which are written as their content (C2-A-175). */
function keptBreak(nodes: readonly Node[]): Node | undefined {
  const last = nodes[contentLength(nodes) - 1]
  return last?.type === 'small_caps' ? keptBreak(last.children) : endingHardBreak(nodes)
}

/** C2-W-059: a line comment takes the rest of the row, so each text behind it is reported at its own value. */
function loseCommentedTexts(w: RepairWriter, nodes: readonly Node[]): void {
  const comment = nodes.findIndex((node) => node.type === 'comment' && node.form === 'line')
  if (comment < 0) return
  for (const node of nodes.slice(comment + 1)) if (node.type === 'text' && node.value !== '') lose(w, node, 'value')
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
