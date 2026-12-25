// C2-A-069, C2-W-124: a break inside a line of a line block ends that line, so the break is lost and what stands behind it
// is not (carve#8621). The repair rounds compare the lines as they are written.
import {
  forEachSlot, type Inline, isBreak, type LineBlockNode, type LineNode, type Node, type SmallCapsNode, type TextNode, writtenInlines
} from './ast.ts'
import { pushAll } from './arrays.ts'
import { setStandIn, standIn } from './diagnostics.ts'
import { contentLength } from './write-leaf-end.ts'
import { omittedPair } from './write-pairs.ts'
import type { LineEndLosses } from './write-trim.ts'

/** Collects the content of the lines that one line is written as. Each node made for them is added to `made`. */
class LineSplit {
  readonly lines: Inline[][] = [[]]
  private readonly lost: LineEndLosses
  private readonly made: Set<Node>
  /** Whether this is a node inside the line, which is reported itself. */
  private readonly inside: boolean

  constructor(lost: LineEndLosses, made: Set<Node>, inside = false) {
    this.lost = lost
    this.made = made
    this.inside = inside
  }

  /** `follows` says whether content stands behind `nodes` on their line. */
  addAll(nodes: readonly Inline[], follows: boolean): void {
    const end = contentEnd(nodes, follows)
    nodes.forEach((node, at) => {
      if (node.type === 'soft_break') this.addBreak(node)
      else if (node.type === 'hard_break' && hasContentBehind(nodes, at, end)) this.addHardBreak(node, staysBare(nodes, at))
      else if (isUnmarked(node) && holdsBreak(node)) this.addParts(node, hasContentBehind(nodes, at, end))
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

  /** A hard break that keeps its backslash reads back, but its line ends there, so the line is lost at the break (C2-W-124). */
  private addHardBreak(node: Inline, bare: boolean): void {
    if (bare) return this.addBreak(node)
    if (!this.inside) this.lost.push([node, null])
    this.add(node)
    this.lines.push([])
  }

  /** C2-A-175: a node without marks gives its content, so each line holds the part of it that stands there. */
  private addParts(node: Unmarked, follows: boolean): void {
    const inside = new LineSplit(this.lost, this.made, true)
    if (node.type === 'small_caps') inside.addAll(node.children, follows)
    else for (const { base, annotation } of node.pairs) {
      inside.addAll(base, true)
      inside.add(text('('))
      inside.addAll(annotation, true)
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

export function isUnmarked(node: Node): node is Unmarked {
  return node.type === 'small_caps' || node.type === 'ruby'
}

/** Whether `node` is written as nothing, not even a line ending. */
function writesNothing(node: Node): boolean {
  if (node.type === 'text') return node.value === ''
  return omittedPair(node) || (node.type === 'small_caps' && node.children.every(writesNothing))
}

/**
 * How the hard break `nodes[at]` is written: as a bare line ending, or with its backslash behind a blank and at a line
 * start. Null behind a line comment, which can move, or an extension, whose source decides it.
 */
function breakForm(nodes: readonly Node[], at: number): 'bare' | 'kept' | null {
  let last = at - 1
  for (let node = nodes[last]; node !== undefined && writesNothing(node); node = nodes[last]) last--
  const before = nodes[last]
  if (before === undefined || before.type === 'non_breaking_space' || isBreak(before)) return 'kept'
  if (before.type === 'inline_extension' || (before.type === 'comment' && before.form === 'line')) return null
  if (before.type === 'text') return /[ \t]$/u.test(before.value) ? 'kept' : 'bare'
  return before.type === 'small_caps' ? breakForm(before.children, before.children.length) : 'bare'
}

/** Whether the hard break `nodes[at]` is written as a bare line ending. */
export function staysBare(nodes: readonly Node[], at: number): boolean {
  return breakForm(nodes, at) === 'bare'
}

/** Where the content of `nodes` ends: a break at the end of the line starts no other line. `follows` says whether the line goes on. */
function contentEnd(nodes: readonly Node[], follows: boolean): number {
  return follows ? Infinity : contentLength(nodes)
}

/** Whether anything but a comment stands behind `nodes[at]` in front of `end`. */
function hasContentBehind(nodes: readonly Node[], at: number, end: number): boolean {
  return at + 1 < end && nodes[at + 1]?.type !== 'comment'
}

export function holdsBreak(node: Node): boolean {
  if (node.type === 'text' || node.type === 'comment' || node.type === 'code') return false
  return isBreak(node) || writtenInlines(node).some(holdsBreak)
}

function startsWithHardBreak(nodes: readonly Node[]): boolean {
  return nodes.find((node) => !writesNothing(node))?.type === 'hard_break'
}

/** The inline lists that `node` is written as. A ruby writes a parenthesis between two of them. */
export function inlineLists(node: Node): (readonly Node[])[] {
  return node.type === 'ruby' ? node.pairs.flatMap(({ base, annotation }) => [base, annotation]) : [writtenInlines(node)]
}

/**
 * Whether each break in `nodes`, the content of a line or of an unmarked node in it, ends a line there. A break in marks
 * does not end them, so such a line is compared as one.
 */
function breaksCleanly(nodes: readonly Node[], follows: boolean, top: boolean): boolean {
  const end = contentEnd(nodes, follows)
  return nodes.every((node, at) => {
    if (node.type === 'soft_break') return true
    if (node.type === 'hard_break') {
      const form = breakForm(nodes, at)
      // The end of the line takes a bare break in a node, but not one with its backslash.
      return at === nodes.length - 1 && !follows ? top || form === 'kept' : hasContentBehind(nodes, at, end) && form !== null
    }
    if (isUnmarked(node)) {
      const behind = node.type === 'ruby' || hasContentBehind(nodes, at, end)
      // A list behind the parenthesis of a ruby would lose the backslash of a break at its start.
      return inlineLists(node).every((list, index) => (index === 0 || !startsWithHardBreak(list)) && breaksCleanly(list, behind, false))
    }
    return !writtenInlines(node).some(holdsBreak)
  })
}

/** The place of the hard break that ends the line `nodes`, or -1. The comments at the end of a line are written below it. */
function lineEndBreak(nodes: readonly Node[]): number {
  let last = contentLength(nodes) - 1
  while (nodes[last]?.type === 'comment') last--
  return nodes[last]?.type === 'hard_break' ? last : -1
}

/** Adds the breaks below `nodes` that are written as bare line endings to `lost`, but not the hard break that ends the line. */
function loseBreaks(nodes: readonly Node[], lost: LineEndLosses, top: boolean): void {
  const ending = top ? lineEndBreak(nodes) : -1
  nodes.forEach((node, at) => {
    const bare = node.type === 'hard_break' && at !== ending && staysBare(nodes, at)
    if (node.type === 'soft_break' || bare) lost.push([node, null])
    else for (const list of inlineLists(node)) loseBreaks(list, lost, false)
  })
}

/** The content of the line `nodes` up to the hard break that ends it. The soft breaks behind that break are not written. */
function toEndingBreak(nodes: readonly Inline[]): readonly Inline[] {
  const end = contentLength(nodes)
  const plain = nodes.slice(end).every((node) => node.type === 'soft_break' || node.type === 'text')
  return plain && nodes[end - 1]?.type === 'hard_break' ? nodes.slice(0, end) : nodes
}

/** The lines that `lines` are written as, or null where each stays one line. */
function splitLines(lines: LineBlockNode['children'], lost: LineEndLosses, made: Set<Node>): LineBlockNode['children'] | null {
  let changed = false
  const written = lines.flatMap((line): LineBlockNode['children'] => {
    if (line.type !== 'line' || !breaksInside(line.children)) return [line]
    const content = toEndingBreak(line.children)
    if (!breaksInside(content) || !breaksCleanly(content, false, true)) {
      loseBreaks(line.children, lost, true)
      return [line]
    }
    const split = new LineSplit(lost, made)
    split.addAll(content, false)
    if (split.lines.length === 1) return [line]
    loseBreaks(line.children.slice(content.length), lost, true)
    changed = true
    return split.lines.map((children, at): LineNode => split.partOf(line, { ...(at === 0 ? line : {}), type: 'line', children }))
  })
  return changed ? written : null
}

/**
 * The count of source lines that the content `nodes` of a line of a line block is written on, or null where a value holds
 * a line feed, a comment moves below the line or a break at the end is not written.
 */
export function writtenLines(nodes: readonly Node[]): number | null {
  let count = 1
  const last = nodes.at(-1)
  const pending = [...(last?.type === 'hard_break' ? nodes.slice(0, -1) : nodes)]
  if (pending.length > 0 && last !== undefined && last.type !== 'hard_break' && endsInBreak(last)) return null
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'comment' || Object.values(node).some((value) => typeof value === 'string' && value.includes('\n'))) return null
    if (isBreak(node)) count++
    else for (const list of inlineLists(node)) pushAll(pending, list)
  }
  return count
}

/** Whether `node` ends in a break, or in nothing that shows whether one stands before it. */
function endsInBreak(node: Node): boolean {
  if (isBreak(node) || writesNothing(node)) return true
  const last = node.type === 'small_caps' ? node.children.at(-1) : undefined
  return last !== undefined && endsInBreak(last)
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
  const undo: [LineBlockNode, LineBlockNode['children']][] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type !== 'line_block') {
      forEachSlot(node, (children) => pushAll(pending, children))
      continue
    }
    const lines = splitLines(node.children, lost, made)
    if (lines === null) continue
    undo.push([node, node.children])
    node.children = lines
  }
  return () => { for (const [block, lines] of undo) block.children = lines }
}
