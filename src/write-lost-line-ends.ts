// C2-W-117, C2-W-016: a line feed in a text reads back as a soft break, a CR at the end of a line as part of its line ending,
// and the blanks at the start of a line as its indent. The comparison with the parse stops at a blank line in a heading and at
// a lost section around it, so the nodes that lose something at a line end there are found by their place.
import { forEachSlot, isBreak, type Node } from './ast.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { holdsNothing, writesFallback } from './write-pairs.ts'

/** What stands behind a place: the end of its line, the one CR that this end takes, or content of that line. */
type Behind = 'line' | 'cr' | 'content'

/** A node that loses something at a line end, by its path below the slot of the content, and the field that its loss names. */
export type LostLineEnd = [path: string, field: 'value' | null]

const BLANKS = /^[ \t]*$/u
const LOSES_CHARACTERS = /^[ \t]|[\r\n]/u
const STARTS_BLANK = /^[ \t]/u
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
  return node.type === 'small_caps' || (node.type === 'inline_extension' && writesFallback(node))
}

/** Reads the content of a leaf from its end to its start. */
class LineEnds {
  readonly found: LostLineEnd[] = []
  /** The texts whose blanks are lost if a line starts in front of them. */
  private blanks: string[] = []

  /** Reads `nodes` at `slot`, and returns what stands behind the place in front of them. */
  visit(nodes: readonly Node[], slot: string, behind: Behind): Behind {
    let ends = behind
    for (let at = nodes.length - 1; at >= 0; at--) {
      const node = nodes[at]
      if (node === undefined || holdsNothing(node)) continue
      const path = `${slot}/${at}`
      if (isBreak(node)) this.startLine()
      if (node.type === 'soft_break') ends = 'line'
      else if (node.type === 'text') ends = this.visitText(node.value, path, ends)
      else ends = this.visitNode(node, path, ends)
    }
    return ends
  }

  /** A line starts at this place. */
  startLine(): void {
    for (const path of this.blanks) this.found.push([path, 'value'])
    this.blanks = []
  }

  private visitText(value: string, path: string, behind: Behind): Behind {
    if (BLANKS.test(value)) {
      if (behind === 'content') this.blanks.push(path)
      return behind
    }
    if (/\n[ \t]*$/u.test(value)) this.startLine()
    this.blanks = STARTS_BLANK.test(value) ? [path] : []
    if (value.includes('\n') || (behind === 'line' && ENDS_IN_CR.test(value))) this.found.push([path, 'value'])
    return startOf(value, behind)
  }

  private visitNode(node: Node, path: string, behind: Behind): Behind {
    if (node.type === 'ruby' && node.pairs.length === 0) return behind
    const isPlain = hasNoSigns(node)
    if (!isPlain) this.blanks = []
    // A no-break space at a line end reads back as a hard break.
    if (node.type === 'non_breaking_space' && behind !== 'content') this.found.push([path, null])
    let ends: Behind = 'content'
    forEachSlot(node, (children, step, single) => {
      if (single || !writesSlotOf(node, step)) return
      const before = this.visit(children, `${path}/${step}`, isPlain ? behind : 'content')
      if (isPlain) ends = before
      else this.blanks = []
    })
    return ends
  }
}

/** The nodes in the content `nodes` of a leaf that lose something at a line end. */
export function lostLineEnds(nodes: readonly Node[]): LostLineEnd[] {
  // Most headings hold plain text on one line.
  if (nodes.every((node) => node.type === 'text' && !LOSES_CHARACTERS.test(node.value))) return []
  const ends = new LineEnds()
  ends.visit(nodes, '', 'line')
  ends.startLine()
  return ends.found
}
