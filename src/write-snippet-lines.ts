// C2-W-159: a snippet value is one line. The writer runs on a tree with a space in place of each line break of a value, so
// its readback compares what was written, and the value is put back after it.
import { spliceAll } from './arrays.ts'
import { setStandIn } from './diagnostics.ts'
import { forEachSlot, isBreak, type DocumentNode, type Node, type TextNode } from './ast.ts'
import { writesFallback } from './write-pairs.ts'
import { type LineEndLosses, trimLineEnds } from './write-trim.ts'

const LINE_FEEDS = /\n/gu

class SnippetLine {
  /** Each list that held a break, with its nodes as they were. */
  private readonly replaced: [Node[], Node[]][] = []
  private readonly lost: LineEndLosses
  private readonly made: Set<Node>

  constructor(lost: LineEndLosses, made: Set<Node>) {
    this.lost = lost
    this.made = made
  }

  /** Puts a space in place of each break of `nodes`, in any slot that is written, except the break `kept`. */
  replace(nodes: Node[], kept: Node | null): void {
    const original = [...nodes]
    let changed = false
    for (const [at, node] of original.entries()) {
      const written = node === kept ? node : this.onOneLine(node)
      if (written === node) continue
      nodes[at] = written
      changed = true
    }
    if (changed) this.replaced.push([nodes, original])
  }

  private onOneLine(node: Node): Node {
    if (isBreak(node)) return this.text(node, null, { type: 'text', value: ' ' })
    if (node.type === 'text') {
      if (!node.value.includes('\n')) return node
      return this.text(node, 'value', { ...node, type: 'text', value: node.value.replace(LINE_FEEDS, ' ') })
    }
    // The source form of an extension is written in place of its content.
    if (node.type !== 'inline_extension' || !node.name.includes('.') || writesFallback(node)) {
      forEachSlot(node, (nodes) => { this.replace(nodes as Node[], null) })
    }
    return node
  }

  private text(source: Node, field: 'value' | null, text: TextNode): TextNode {
    setStandIn(text, source)
    this.made.add(text)
    this.lost.push([source, field])
    return text
  }

  restore(): void {
    for (const [nodes, original] of this.replaced) spliceAll(nodes, 0, nodes.length, original)
  }
}

/** The hard breaks that end a value only because the node around or behind them gave way. The last child is none. */
const placedBreaks = new WeakSet<Node>()

/** Marks the hard break that ends `placed`, where the list `supplied` it was made of did not end in one. */
export function markPlacedBreak(supplied: readonly Node[], placed: Node[]): void {
  const last = endBreak(placed)
  if (last === null || endBreak(supplied) !== null) return
  // A tree may hold one node at two places.
  const copy = { ...last }
  placed[placed.lastIndexOf(last)] = copy
  placedBreaks.add(copy)
}

/**
 * The hard break at the end of a value, which is a backslash there. An empty text behind it writes nothing. A line comment
 * would take the backslash as its content.
 */
function endBreak(nodes: readonly Node[]): Node | null {
  if (nodes.some((node) => node.type === 'comment' && node.form === 'line')) return null
  let at = nodes.length - 1
  for (let node = nodes[at]; node?.type === 'text' && node.value === ''; node = nodes[at]) at--
  const last = nodes[at]
  return last?.type === 'hard_break' && !placedBreaks.has(last) ? last : null
}

/**
 * Writes each snippet value of `document` on one line: `lost` gains its breaks, `made` the texts for them. The space of a
 * break that ends the line goes with the blanks before it (C2-W-151). Returns a function per changed value that restores it.
 */
export function spaceSnippetBreaks(document: DocumentNode, lost: LineEndLosses, made: Set<Node>): (() => void)[] {
  const restores: (() => void)[] = []
  for (const node of document.children) {
    if (node.type !== 'snippet_definition' || !changesOnOneLine(node.children)) continue
    const line = new SnippetLine(lost, made)
    line.replace(node.children, endBreak(node.children))
    const untrim = trimLineEnds(node, () => false, null, lost)
    restores.push(() => {
      untrim?.()
      line.restore()
    })
  }
  return restores
}

/** Whether `spaceSnippetBreaks` edits the slots of `node`, which another node may share and which may be fixed. */
export function needsSnippetCopy(node: Node): boolean {
  return node.type === 'snippet_definition' && changesOnOneLine(node.children)
}

/** Whether `nodes` hold a line break, a line feed, or a no-break space, which the end of the line can take (C2-W-016). */
function changesOnOneLine(nodes: readonly Node[]): boolean {
  for (const node of nodes) {
    if (node.type === 'text') {
      if (node.value.includes('\n')) return true
    } else if (isBreak(node) || node.type === 'non_breaking_space') {
      return true
    } else {
      let found = false
      forEachSlot(node, (children) => { found ||= changesOnOneLine(children) })
      if (found) return true
    }
  }
  return false
}
