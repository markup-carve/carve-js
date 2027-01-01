// C2-A-069, C2-W-117, C2-W-124: each line of a line block is its own inline content, so a mark, a link or a note around a
// break inside a line reads back as text. That node and the break are the loss. The rest of the block reads back.
import { type DocumentNode, forEachSlot, isBreak, type LineBlockNode, type Node } from './ast.ts'
import { pushAll } from './arrays.ts'
import { treeKey } from './ast-json.ts'
import { standIn } from './diagnostics.ts'
import { joinBlankLines } from './write-code-span.ts'
import { parseWritten } from './write-readback.ts'
import { breakForm, holdsBreak, inlineLists, isUnmarked, lineEndBreak, staysBare, writtenLines } from './write-split-lines.ts'
import { lose, type ReadbackWriter, type RepairWriter } from './write-state.ts'

type LossWriter = ReadbackWriter & RepairWriter

/** A text that a line changes on its own: a control character, half a surrogate pair or a blank at an edge. */
const CHANGED_ALONE = /[\p{Cc}\p{Cs}]|^[ \t]|[ \t]$/u

/** Whether `node` is written as one span with a line feed in it: a code span takes a space for the line feeds at a blank line. */
function isBrokenSpan(node: Node): boolean {
  if (node.type === 'code') return joinBlankLines(node.value).includes('\n')
  const isSpan = node.type === 'math' || node.type === 'literal_inline' || node.type === 'raw_inline' || node.type === 'critic_comment' ||
    (node.type === 'comment' && node.form === 'braced')
  return isSpan && node.value.includes('\n')
}

/** Whether a text or a span in `node` holds a line feed, which ends the line like a break does. */
function holdsLineFeed(node: Node): boolean {
  if (node.type === 'text') return node.value.includes('\n')
  if (isBrokenSpan(node)) return true
  // Its source is written in place of its content.
  if (node.type === 'inline_extension' && node.source !== undefined) return false
  return inlineLists(node).some((list) => list.some(holdsLineFeed))
}

/**
 * The nodes of `nodes` that a break or a line feed inside them ends, each before the breaks it holds that are not written. A hard break
 * keeps its backslash behind a blank and at a line start, so there only the mark around it is lost.
 */
function crossedNodes(nodes: readonly Node[], marked: boolean): Node[] {
  return nodes.flatMap((node, at): Node[] => {
    if (isBreak(node)) return marked && (node.type === 'soft_break' || staysBare(nodes, at)) ? [node] : []
    // The write reports a code or math span alone in its line.
    if (isBrokenSpan(node)) return marked || (node.type !== 'code' && node.type !== 'math') ? [node] : []
    if (node.type === 'text' || node.type === 'comment') return []
    const unmarked = isUnmarked(node)
    const inside = inlineLists(node).flatMap((list) => crossedNodes(list, marked || !unmarked))
    return !unmarked && (holdsBreak(node) || holdsLineFeed(node)) ? [node, ...inside] : inside
  })
}

function nodesBelow(root: Node): Node[] {
  const found: Node[] = []
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node)
    forEachSlot(node, (children) => pushAll(pending, children))
  }
  return found
}

/** The hard breaks below `node` that are written with a backslash for sure. The one that ends the line `node` always is. */
function slashedBreaks(node: Node, isLine: boolean): Node[] {
  return inlineLists(node).flatMap((list) => {
    const ending = isLine ? lineEndBreak(list) : -1
    return list.flatMap((child, at) => child.type !== 'hard_break' ? slashedBreaks(child, false)
      : at === ending || breakForm(list, at) === 'kept' ? [child] : [])
  })
}

function nodeKey(node: Node): string {
  return JSON.stringify(node, (name, value: unknown) => (name === 'pos' ? undefined : value))
}

/** How often each node stands below `root`. */
function nodeCounts(nodes: readonly Node[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const node of nodes) counts.set(nodeKey(node), (counts.get(nodeKey(node)) ?? 0) + 1)
  return counts
}

function typeCounts(nodes: readonly Node[]): Map<Node['type'], number> {
  const counts = new Map<Node['type'], number>()
  for (const { type } of nodes) counts.set(type, (counts.get(type) ?? 0) + 1)
  return counts
}

/** Whether `values` lacks the value of the span `node`: the marks of a broken span can pair again and make spans of their own. */
function isGone(node: Node, values: ReadonlySet<string>): boolean {
  return (node.type === 'code' || node.type === 'math') && !/[\p{Cc}\p{Cs}]/u.test(node.value) && !values.has(`${node.type} ${node.value}`)
}

/** What the marks over a line end take in a document. */
class CrossedLines {
  /** The lost nodes. */
  readonly nodes = new Set<Node>()
  /** The other nodes of their line blocks that read back. */
  readonly kept = new Set<Node>()
  /** The other nodes that do not read back, where the loss of their block or line was the only one to cover them. */
  readonly unread = new Set<Node>()
  /** The texts with a line feed beside the crossed marks, which lose their value. */
  readonly split = new Set<Node>()
  private readonly reported: ReadonlySet<Node | null>
  private readonly read: (at: number) => LineBlockNode | null

  /** `reported` holds the nodes with a loss. `read` gives what a line block reads back as, or null where that is unknown. */
  constructor(reported: ReadonlySet<Node | null>, read: (at: number) => LineBlockNode | null) {
    this.reported = reported
    this.read = read
  }

  /** Adds the lost nodes of `block`, the line block `at` of the document. */
  add(block: LineBlockNode, at: number): void {
    const crossed = block.children.map((line) => line.type === 'line' ? crossedNodes(line.children, false) : [])
    if (crossed.every((nodes) => nodes.length === 0)) return
    for (const nodes of crossed) for (const node of nodes) this.nodes.add(node)
    this.kept.add(block)
    block.children.forEach((line, index) => {
      if (line.type !== 'line') return
      this.kept.add(line)
      if ((crossed[index] ?? []).length > 0) this.keepTexts(line, crossed[index] ?? [])
    })
    this.keepLines(block, this.read(at))
  }

  /**
   * The signs of a crossed mark join the text beside them, which is no loss of that text. A line feed in a crossed mark
   * is the loss of the mark, so there each line of a text counts alone.
   */
  private keepTexts(line: Node, marks: readonly Node[]): void {
    const crossed = new Set<Node>()
    // An outer mark stands before the marks in it.
    for (const mark of marks) if (!crossed.has(mark)) for (const node of nodesBelow(mark)) crossed.add(node)
    for (const node of nodesBelow(line)) {
      if (node.type !== 'text') continue
      const lines = crossed.has(node) ? node.value.split('\n') : [node.value]
      if (!lines.some((value) => CHANGED_ALONE.test(value))) this.kept.add(node)
      else if (lines.length === 1 && node.value.includes('\n')) this.split.add(node)
    }
  }

  /** Compares each line with the lines it reads back as, and the whole blocks where it is unsure which lines those are. */
  private keepLines(block: LineBlockNode, read: LineBlockNode | null): void {
    if (read === null) return
    const counts = block.children.map((line) => line.type === 'line' ? writtenLines(line.children) : 1)
    const total = counts.reduce<number>((sum, count) => sum + (count ?? NaN), 0)
    if (total !== read.children.length) return this.keepRead(block.children, read.children)
    let start = 0
    block.children.forEach((line, index) => {
      const end = start + (counts[index] ?? 1)
      this.keepRead([line], read.children.slice(start, end))
      start = end
    })
  }

  private keepRead(lines: readonly Node[], back: readonly Node[]): void {
    const read = nodeCounts(back.flatMap(nodesBelow))
    const nodes = lines.flatMap(nodesBelow).filter((node) => !this.nodes.has(node))
    const written = nodeCounts(nodes)
    for (const node of nodes) if ((read.get(nodeKey(node)) ?? 0) >= (written.get(nodeKey(node)) ?? 0)) this.kept.add(node)
    // Of several breaks, those with a backslash are the ones that the source holds.
    const breaks = lines.flatMap((line) => slashedBreaks(line, line.type === 'line'))
    if (back.flatMap(nodesBelow).filter(({ type }) => type === 'hard_break').length >= breaks.length) {
      for (const node of breaks) if (!this.nodes.has(node)) this.kept.add(node)
    }
    this.findUnread(lines, back)
  }

  /** The outermost nodes of `lines` of which the parse `back` holds fewer than the tree. */
  private findUnread(lines: readonly Node[], back: readonly Node[]): void {
    const below = back.flatMap(nodesBelow)
    const left = typeCounts(below)
    const values = new Set(below.flatMap((node) => node.type === 'code' || node.type === 'math' ? [`${node.type} ${node.value}`] : []))
    for (const node of lines.flatMap(nodesBelow)) if (!this.nodes.has(node)) left.set(node.type, (left.get(node.type) ?? 0) - 1)
    const pending = [...lines]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const isUnread = !this.nodes.has(node) && !this.kept.has(node) && !this.reported.has(node) && node.type !== 'text' &&
        ((left.get(node.type) ?? 0) < 0 || isGone(node, values))
      if (isUnread) this.unread.add(node)
      else if (this.nodes.has(node) || this.kept.has(node) || !this.reported.has(node)) {
        forEachSlot(node, (children) => pushAll(pending, children))
      }
    }
  }
}

/** Puts the losses of each line that a mark crosses at the mark and its breaks, and takes those of nodes that read back. */
export function loseCrossedMarks(w: LossWriter, document: DocumentNode, source: string): void {
  const blocks = lineBlocks(document)
  let tree: DocumentNode | undefined
  let read: LineBlockNode[] | undefined
  const { entries, nodes } = w.losses
  const crossed = new CrossedLines(new Set(nodes.map((node) => node === null ? null : standIn(node))), (at) => {
    tree ??= parseWritten(w, source)
    read ??= lineBlocks(tree)
    return read.length === blocks.length ? read[at] ?? null : null
  })
  blocks.forEach((block, at) => { crossed.add(block, at) })
  if (crossed.nodes.size === 0) return
  // The loss of a span covers that of its value.
  const isCovered = (node: Node, at: number): boolean =>
    entries[at]?.code === 'field-unspellable' && isBrokenSpan(node) && crossed.nodes.has(node)
  const stays = nodes.map((node, at) => node === null || !(crossed.kept.has(standIn(node)) || isCovered(standIn(node), at)))
  w.losses.entries = entries.filter((_, at) => stays[at])
  w.losses.nodes = nodes.filter((_, at) => stays[at])
  for (const node of crossed.nodes) lose(w, node, null)
  for (const node of lostIn(document, tree, crossed.unread)) lose(w, node, null)
  for (const node of crossed.split) lose(w, node, 'value')
}

/** Those of `nodes` that all of `back` holds fewer of than `document`: a fence in a span ends the block, so its rest stands behind it. */
function lostIn(document: DocumentNode, back: DocumentNode | undefined, nodes: ReadonlySet<Node>): Node[] {
  if (back === undefined || nodes.size === 0) return []
  const types = new Set([...nodes].map(({ type }) => type))
  const counts = (root: Node): Map<string, number> => {
    const found = new Map<string, number>()
    for (const node of nodesBelow(root)) if (types.has(node.type)) found.set(treeKey(node), (found.get(treeKey(node)) ?? 0) + 1)
    return found
  }
  const [written, read] = [counts(document), counts(back)]
  return [...nodes].filter((node) => (read.get(treeKey(node)) ?? 0) < (written.get(treeKey(node)) ?? 1))
}

/** The line blocks of `document`. Those in a caption or a cell are written as its text. */
function lineBlocks(document: Node): LineBlockNode[] {
  const found: LineBlockNode[] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'line_block') found.push(node)
    if (node.type !== 'caption' && node.type !== 'table_cell') forEachSlot(node, (children) => pushAll(pending, children))
  }
  return found
}
