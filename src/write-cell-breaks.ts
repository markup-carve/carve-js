// C2-I-102, C2-W-117: a row of a pipe table is one line, so a break in a cell is written as a space and does not read back.
import { type Inline, forEachSlot, isBreak, isQualifiedExtension, type Node, type TableCellNode } from './ast.ts'
import { endingHardBreak } from './write-leaf-end.ts'
import { lose, type RepairWriter } from './write-state.ts'

/** Reports each break in `cell`, which has no continuation rows, but a hard break at its end, which reads back. */
export function loseCellBreaks(w: RepairWriter, cell: TableCellNode): void {
  const block = cell.children[0]
  if (block?.type !== 'cell_paragraph') return
  const kept = endingHardBreak(block.children)
  const pending: Node[] = [...block.children]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBreak(node)) {
      if (node !== kept) lose(w, node, null)
    } else for (const child of writtenInlines(w, node)) pending.push(child)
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
