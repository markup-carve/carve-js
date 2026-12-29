// C2-W-117, C2-W-016: a line feed in a text reads back as a soft break, and a CR at the end of a line as part of its line
// ending. The comparison with the parse stops at a blank line in a heading and at a lost section around it, so the texts that
// lose a line end there are found by their place.
import { forEachSlot, type Node } from './ast.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { isUnmarked } from './write-split-lines.ts'
import { holdsNothing, writesFallback } from './write-pairs.ts'

/** What stands behind a place: the end of its line, or content of that line. */
type Behind = 'line' | 'content'

const BLANKS = /^[ \t]*$/u
const STARTS_LINE = /^[ \t]*\n/u
const ENDS_IN_CR = /\r[ \t]*$/u

/** Whether the writer writes the content of `node` without signs around it. */
function hasNoSigns(node: Node): boolean {
  return isUnmarked(node) || (node.type === 'inline_extension' && writesFallback(node))
}

/** Adds the paths of the texts in `nodes` at `slot` that lose a line end. Returns what stands behind the place in front of them. */
function visit(nodes: readonly Node[], slot: string, behind: Behind, found: string[]): Behind {
  let ends = behind
  for (let at = nodes.length - 1; at >= 0; at--) {
    const node = nodes[at]
    if (node === undefined || holdsNothing(node)) continue
    const path = `${slot}/${at}`
    if (node.type === 'soft_break') ends = 'line'
    else if (node.type !== 'text') ends = visitBelow(node, path, ends, found)
    else if (!BLANKS.test(node.value)) {
      if (node.value.includes('\n') || (ends === 'line' && ENDS_IN_CR.test(node.value))) found.push(path)
      ends = STARTS_LINE.test(node.value) ? 'line' : 'content'
    }
  }
  return ends
}

function visitBelow(node: Node, path: string, behind: Behind, found: string[]): Behind {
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

/** The paths, below the slot of them, of the texts in the content `nodes` of a leaf that lose a line end. */
export function lostLineEnds(nodes: readonly Node[]): string[] {
  const found: string[] = []
  visit(nodes, '', 'line', found)
  return found
}
