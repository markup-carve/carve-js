// C2-A-069, C2-W-124: a break inside a line of a line block ends that line, so the break is lost and what stands behind it
// is not (carve#8621). The repair rounds compare the lines as they are written.
import { forEachSlot, type Inline, isBreak, type LineNode, type Node, type SmallCapsNode, type TextNode, writtenInlines } from './ast.ts'
import { pushAll } from './arrays.ts'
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

  addAll(nodes: readonly Inline[]): void {
    nodes.forEach((node, at) => {
      if (node.type === 'soft_break' || endsLine(nodes, at)) this.addBreak(node)
      else if (isUnmarked(node) && holdsBreak(node)) this.addParts(node)
      else this.add(node)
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
  private addParts(node: Unmarked): void {
    const inside = new LineSplit(this.lost, this.made)
    if (node.type === 'small_caps') inside.addAll(node.children)
    else for (const { base, annotation } of node.pairs) {
      inside.addAll(base)
      inside.add(text('('))
      inside.addAll(annotation)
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

type Unmarked = Extract<Inline, { type: 'small_caps' | 'ruby' }>

function isUnmarked(node: Node): node is Unmarked {
  return node.type === 'small_caps' || node.type === 'ruby'
}

/** Whether the hard break `nodes[at]` is surely written as a bare line ending: a blank or a line start before it keeps its backslash. */
function endsLine(nodes: readonly Node[], at: number): boolean {
  if (nodes[at]?.type !== 'hard_break') return false
  const before = nodes[at - 1]
  const after = nodes[at + 1]
  if (after === undefined || after.type === 'comment' || isBreak(after)) return false
  return before?.type === 'code' || (before?.type === 'text' && /[^ \t]$/u.test(before.value))
}

function holdsBreak(node: Node): boolean {
  if (node.type === 'text' || node.type === 'comment' || node.type === 'code') return false
  return isBreak(node) || writtenInlines(node).some(holdsBreak)
}

/**
 * Whether each break in `nodes`, the content of a line or of an unmarked node in it, ends a line there. A break in marks
 * does not end them, and a hard break may keep its backslash, so such a line is compared as one.
 */
function breaksCleanly(nodes: readonly Node[], top: boolean): boolean {
  return nodes.every((node, at) => {
    if (node.type === 'soft_break') return true
    if (node.type === 'hard_break') return top && (at === nodes.length - 1 || endsLine(nodes, at))
    if (isUnmarked(node)) return breaksCleanly(writtenInlines(node), false)
    return !writtenInlines(node).some(holdsBreak)
  })
}

/** Adds the soft breaks below `nodes` to `lost`. */
function loseBreaks(nodes: readonly Node[], lost: LineEndLosses): void {
  for (const node of nodes) {
    if (node.type === 'soft_break') lost.push([node, null])
    else loseBreaks(writtenInlines(node), lost)
  }
}

/** The lines that `lines` are written as, or null where each stays one line. */
function splitLines(lines: readonly Node[], lost: LineEndLosses, made: Set<Node>): Node[] | null {
  let changed = false
  const written = lines.flatMap((line): Node[] => {
    if (line.type !== 'line' || !breaksInside(line.children)) return [line]
    if (!breaksCleanly(line.children, true)) {
      loseBreaks(line.children, lost)
      return [line]
    }
    const split = new LineSplit(lost, made)
    split.addAll(line.children)
    if (split.lines.length === 1) return [line]
    changed = true
    return split.lines.map((children, at): LineNode => split.partOf(line, { ...(at === 0 ? line : {}), type: 'line', children }))
  })
  return changed ? written : null
}

/** Whether `nodes`, the content of a line, hold a break. A hard break at the end of the line is its own spelling. */
function breaksInside(nodes: readonly Node[]): boolean {
  return nodes.some((node, at) => (node.type === 'hard_break' ? at < nodes.length - 1 : holdsBreak(node)))
}

/** Whether a line of the line block `lines` holds a break before its end. */
export function holdsLineBreak(lines: readonly Node[]): boolean {
  return lines.some((line) => line.type === 'line' && breaksInside(line.children))
}

/**
 * Splits the lines of each line block below `document` at their breaks. The breaks are added to `lost` and the nodes made
 * for the parts to `made`. Returns the function that restores the tree.
 */
export function splitLineBlocks(document: Node, lost: LineEndLosses, made: Set<Node>): () => void {
  const undo: [Node[], Node[]][] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const block = node.type === 'line_block' ? node.children as Node[] : null
    const lines = block === null ? null : splitLines(block, lost, made)
    if (block !== null && lines !== null) {
      undo.push([block, [...block]])
      replaceAll(block, lines)
    }
    if (block === null) forEachSlot(node, (children) => pushAll(pending, children))
  }
  return () => { for (const [block, lines] of undo.reverse()) replaceAll(block, lines) }
}

function replaceAll(list: Node[], nodes: readonly Node[]): void {
  list.length = 0
  pushAll(list, nodes)
}
