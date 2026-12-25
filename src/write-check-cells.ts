// C2-L-035: a pipe table cell has no soft break, so the comparison reads a space in its place.
import { childNodes, type Node } from './ast.ts'
import { type Check, standIn } from './write-check-state.ts'
import { IN_CELL } from './write-inline-flags.ts'
import { withoutEndBreaks } from './write-leaf-end.ts'

/**
 * `es`, the content of `owner`, with the space that a cell writes in place of each soft break. The parse drops the spaces at
 * the ends of a cell. Behind a line comment the row ends instead (C2-L-021).
 */
export function withCellSpaces(c: Check, es: readonly Node[], owner: Node): readonly Node[] {
  if (!es.some((node, at) => isSpace(c, node, es[at - 1]))) return es
  return (owner.type === 'cell_paragraph' ? withoutEndBreaks(es) : es).map((node, at, nodes) => {
    if (!isSpace(c, node, nodes[at - 1])) return node
    const space = standIn(c.w, node, 'soft_break', ' ')
    c.w.lostContent.add(space)
    return space
  })
}

function isSpace(c: Check, node: Node, before: Node | undefined): boolean {
  if (node.type !== 'soft_break' || (before?.type === 'comment' && before.form === 'line')) return false
  return (c.flags & IN_CELL) !== 0 || (c.isPlaced && c.w.lost.has(node))
}

/** How many soft breaks inside `node` a cell writes as a space. */
export function spacesWithin(c: Check, node: Node): number {
  return childNodes(node).reduce((sum, child, at, nodes) => sum + (isSpace(c, child, nodes[at - 1]) ? 1 : spacesWithin(c, child)), 0)
}

const LF = 10
const SPACE = 32

/** Whether the source holds `written` for the byte `spelled` of a node: a line end in a cell stands there as a space. */
export function isWrittenAs(c: Check, spelled: number, written: number | undefined): boolean {
  return spelled === written || (spelled === LF && written === SPACE && (c.isPlaced || (c.flags & IN_CELL) !== 0))
}
