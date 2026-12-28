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

/** The breaks found, and how many of them have content behind them. */
interface Found {
  readonly breaks: LostBreak[]
  before: number
}

/** A hard break with `held` stands where no row can start; its backslash and the space behind it read as a no-break space. */
function readList(list: Node[], held: boolean, found: Found): void {
  list.forEach((node, at) => {
    if (node.type === 'soft_break') found.breaks.push({ list, at, reads: { type: 'text', value: ' ' } })
    else if (node.type === 'hard_break') {
      if (held) found.breaks.push({ list, at, reads: { type: 'non_breaking_space' } })
    } else if (node.type === 'text') {
      if (/[^ \t]/u.test(node.value)) found.before = found.breaks.length
    } else if (!readUnmarked(node, held, found)) {
      readContent(node, held, found)
      found.before = found.breaks.length
    }
  })
}

/** Reads a form that is written as its content. False for any other node. */
function readUnmarked(node: Node, held: boolean, found: Found): boolean {
  if (node.type === 'small_caps') readList(node.children, held, found)
  else if (node.type === 'inline_extension' && isQualifiedExtension(node) && writesFallback(node)) {
    readList(node.fallback ?? node.children, held, found)
  } else return false
  return true
}

function readContent(node: Node, held: boolean, found: Found): void {
  if (node.type === 'ruby') {
    for (const pair of node.pairs) {
      readList(pair.base, held, found)
      readList(pair.annotation, true, found)
    }
  } else if (node.type !== 'inline_extension' || !isQualifiedExtension(node)) {
    forEachSlot(node, (children, _, single) => {
      if (!single) readList(children as Node[], true, found)
    })
  }
}

/**
 * The breaks of the content `nodes` of a pipe table cell that have no spelling, once its marks are split. Those that end
 * the content are left out: the comparison has nothing to find behind them.
 */
export function lostBreaks(nodes: Node[]): LostBreak[] {
  const found: Found = { breaks: [], before: 0 }
  readList(nodes, false, found)
  // Those that start the content stay too: the parse drops their spaces.
  const start = nodes.findIndex((node) => node.type !== 'soft_break')
  const breaks = start < 0 ? [] : found.breaks.slice(start, found.before)
  return breaks.length > 0 && holdsLineComment(nodes) ? [] : breaks
}
