// C2-A-069, C2-W-124: a break inside a line of a line block ends that line, so the break is lost and what stands behind it
// is not (carve#8621). The repair rounds compare the lines as they are written.
import { type Inline, type LineNode, type Node, type SmallCapsNode, type TextNode, writtenInlines } from './ast.ts'
import { setStandIn, standIn } from './diagnostics.ts'
import type { LineEndLosses } from './write-trim.ts'

/** Collects the content of the lines that one line is written as. Each node made for them is added to `made`. */
class LineSplit {
  readonly lines: Inline[][] = [[]]
  private readonly lost: LineEndLosses
  private readonly made: Set<Node>

  constructor(lost: LineEndLosses, made: Set<Node>) {
    this.lost = lost
    this.made = made
  }

  addAll(nodes: readonly Inline[], top: boolean): void {
    nodes.forEach((node, at) => {
      if (node.type === 'soft_break' || (top && endsLine(nodes, at))) this.addBreak(node)
      else if ((node.type === 'small_caps' || node.type === 'ruby') && holdsBreak(node)) this.addParts(node)
      else {
        this.add(node)
        loseBreaks(writtenInlines(node), this.lost)
      }
    })
  }

  private add(node: Inline): void {
    this.lines.at(-1)?.push(node)
  }

  private addBreak(node: Inline): void {
    const before = this.lines.at(-1)?.at(-1)
    // A comment at the end of a line of a line block is written below it. One before a break stays where it stands.
    if (before?.type === 'comment' && before.form === 'line') this.add(this.caps(node, []))
    this.lost.push([node, null])
    this.lines.push([])
  }

  /** C2-A-175: a node without marks gives its content, so each line holds the part of it that stands there. */
  private addParts(node: Extract<Inline, { type: 'small_caps' | 'ruby' }>): void {
    const inside = new LineSplit(this.lost, this.made)
    if (node.type === 'small_caps') inside.addAll(node.children, false)
    else for (const { base, annotation } of node.pairs) {
      inside.addAll(base, false)
      inside.add(text('('))
      inside.addAll(annotation, false)
      inside.add(text(')'))
    }
    inside.lines.forEach((children, at) => {
      if (at > 0) this.lines.push([])
      this.add(this.caps(node, children))
    })
  }

  private caps(node: Inline, children: Inline[]): SmallCapsNode {
    return this.partOf(node, { type: 'small_caps', children })
  }

  partOf<T extends Node>(node: Node, part: T): T {
    setStandIn(part, standIn(node))
    this.made.add(part)
    return part
  }
}

function text(value: string): TextNode {
  return { type: 'text', value }
}

/** Whether the hard break `nodes[at]` is written as a bare line ending inside a line. */
function endsLine(nodes: readonly Inline[], at: number): boolean {
  const before = nodes[at - 1]
  return nodes[at]?.type === 'hard_break' && at < nodes.length - 1 && before !== undefined && before.type !== 'hard_break' &&
    before.type !== 'soft_break' && !(before.type === 'text' && /(?:^|[ \t])$/u.test(before.value))
}

function holdsBreak(node: Node): boolean {
  if (node.type === 'soft_break') return true
  return (node.type === 'small_caps' || node.type === 'ruby') && writtenInlines(node).some(holdsBreak)
}

/** Adds the soft breaks below `nodes` to `lost`. */
function loseBreaks(nodes: readonly Node[], lost: LineEndLosses): void {
  for (const node of nodes) {
    if (node.type === 'soft_break') lost.push([node, null])
    else loseBreaks(writtenInlines(node), lost)
  }
}

/** The lines that the lines among `blocks` are written as, or null where each stays one line. */
export function splitLines(blocks: readonly Node[], lost: LineEndLosses, made: Set<Node>): Node[] | null {
  let changed = false
  const lines = blocks.flatMap((line): Node[] => {
    if (line.type !== 'line') return [line]
    const split = new LineSplit(lost, made)
    split.addAll(line.children, true)
    if (split.lines.length === 1) return [line]
    changed = true
    return split.lines.map((children, at): LineNode => split.partOf(line, { ...(at === 0 ? line : {}), type: 'line', children }))
  })
  return changed ? lines : null
}
