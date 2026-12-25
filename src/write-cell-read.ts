// C2-W-067, C2-W-117: a break of a cell that has no spelling stands in the tree as what its source reads as while the
// writer runs, so the comparison with the parse finds every escape behind it (C2-W-088). The break itself is reported.
import { forEachSlot, type Inline, isQualifiedExtension, type Node } from './ast.ts'
import { writesFallback } from './write-pairs.ts'

/** A break by its place, and the node that its source reads as. */
interface LostBreak {
  readonly list: Node[]
  readonly at: number
  readonly reads: Inline
}

/** Whether a line comment stands in the nodes. It takes the rest of its row, which has reports of its own (C2-W-059). */
function holdsLineComment(nodes: readonly Node[]): boolean {
  return nodes.some((node) => {
    if (node.type === 'comment') return node.form === 'line'
    let found = false
    forEachSlot(node, (list) => { found ||= holdsLineComment(list) })
    return found
  })
}

/** A hard break with `held` stands where no row can start; its backslash and the space behind it read as a no-break space. */
function readList(list: Node[], held: boolean, found: LostBreak[]): void {
  list.forEach((node, at) => {
    if (node.type === 'soft_break') found.push({ list, at, reads: { type: 'text', value: ' ' } })
    else if (node.type === 'hard_break') {
      if (held) found.push({ list, at, reads: { type: 'non_breaking_space' } })
    } else if (node.type !== 'text') readContent(node, held, found)
  })
}

function readContent(node: Node, held: boolean, found: LostBreak[]): void {
  if (node.type === 'ruby') {
    for (const pair of node.pairs) {
      readList(pair.base, held, found)
      readList(pair.annotation, true, found)
    }
  } else if (node.type === 'inline_extension' && isQualifiedExtension(node)) {
    if (writesFallback(node)) readList(node.fallback ?? node.children, held, found)
  } else {
    forEachSlot(node, (children, _, single) => {
      if (!single) readList(children as Node[], held || node.type !== 'small_caps', found)
    })
  }
}

/** The breaks of the content `nodes` of a pipe table cell that have no spelling, once its marks are split. */
export function lostBreaks(nodes: Node[]): LostBreak[] {
  const found: LostBreak[] = []
  readList(nodes, false, found)
  return found.length > 0 && holdsLineComment(nodes) ? [] : found
}
