// C2-W-117, C2-W-016: a line feed in a text reads back as a soft break, and a CR at the end of a line as part of its line
// ending. The comparison with the parse stops at a blank line in a heading and at a lost section around it, so the nodes that
// lose a line end there are found by their place.
import { forEachSlot, type Node } from './ast.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { holdsNothing, writesFallback } from './write-pairs.ts'
import { isUnmarked } from './write-split-lines.ts'

/** What stands behind a place: the end of its line, the one CR that this end takes, or content of that line. */
type Behind = 'line' | 'cr' | 'content'

/** A node that loses a line end, by its path below the slot of the content, and the field that its loss names. */
export type LostLineEnd = [path: string, field: 'value' | null]

const BLANKS = /^[ \t]*$/u
const LINE_START = /^[ \t]*(\r[ \t]*)?\n/u
const ENDS_IN_CR = /\r[ \t]*$/u
const ONLY_CR = /^[ \t]*\r[ \t]*$/u

/** What `value` with `behind` behind it is for the node in front of it. */
function startOf(value: string, behind: Behind): Behind {
  const start = LINE_START.exec(value)
  if (start !== null) return start[1] === undefined ? 'line' : 'cr'
  return behind === 'line' && ONLY_CR.test(value) ? 'cr' : 'content'
}

/** Whether the writer writes the content of `node` without signs around it. */
function hasNoSigns(node: Node): boolean {
  return isUnmarked(node) || (node.type === 'inline_extension' && writesFallback(node))
}

/**
 * Adds the nodes in `nodes` at `slot` that lose a line end: a text, and a no-break space, which is a hard break there. Returns
 * what stands behind the place in front of them.
 */
function visit(nodes: readonly Node[], slot: string, behind: Behind, found: LostLineEnd[]): Behind {
  let ends = behind
  for (let at = nodes.length - 1; at >= 0; at--) {
    const node = nodes[at]
    if (node === undefined || holdsNothing(node)) continue
    const path = `${slot}/${at}`
    if (node.type === 'soft_break') ends = 'line'
    else if (node.type === 'non_breaking_space') {
      if (ends !== 'content') found.push([path, null])
      ends = 'content'
    } else if (node.type !== 'text') ends = visitBelow(node, path, ends, found)
    else if (!BLANKS.test(node.value)) {
      if (node.value.includes('\n') || (ends === 'line' && ENDS_IN_CR.test(node.value))) found.push([path, 'value'])
      ends = startOf(node.value, ends)
    }
  }
  return ends
}

function visitBelow(node: Node, path: string, behind: Behind, found: LostLineEnd[]): Behind {
  if (node.type === 'ruby' && node.pairs.length === 0) return behind
  const isPlain = node.type !== 'ruby' && hasNoSigns(node)
  let ends: Behind = 'content'
  forEachSlot(node, (children, step, single) => {
    if (single || !writesSlotOf(node, step)) return
    const before = visit(children, `${path}/${step}`, isPlain ? behind : 'content', found)
    if (isPlain) ends = before
  })
  return ends
}

/** The nodes in the content `nodes` of a leaf that lose a line end. */
export function lostLineEnds(nodes: readonly Node[]): LostLineEnd[] {
  const found: LostLineEnd[] = []
  visit(nodes, '', 'line', found)
  return found
}
