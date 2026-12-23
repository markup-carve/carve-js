// C2-W-080, C2-W-125 case eight: what the writer knows of the links and spans of a document that start with a caret.
import { type DivNode, forEachSlot, type Node } from './ast.ts'

/** What `holdsCaretPair` found in a document, by node. */
export class CaretPairMemo {
  readonly found = new Map<Node, boolean>()
  private bareBreaks: Set<Node> | null = null
  private readonly roots: readonly Node[]
  private readonly opensHardBreaks: (node: DivNode) => boolean

  constructor(roots: readonly Node[], opensHardBreaks: (node: DivNode) => boolean) {
    this.roots = roots
    this.opensHardBreaks = opensHardBreaks
  }

  /** C2-W-080: whether a hard break is written as the bare line ending. Behind a blank or another break it takes its backslash. */
  isBare(node: Node, before: Node | undefined): boolean {
    if (before?.type !== 'text' || /[ \t]$/u.test(before.value)) return false
    this.bareBreaks ??= this.collectBareBreaks()
    return this.bareBreaks.has(node)
  }

  private collectBareBreaks(): Set<Node> {
    const breaks = new Set<Node>()
    const pending: [Node, boolean][] = this.roots.map((root) => [root, false])
    for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
      const [node, below] = item
      if (below && node.type === 'hard_break') breaks.add(node)
      const bare = below || node.type === 'line_block' || (node.type === 'div' && this.opensHardBreaks(node))
      forEachSlot(node, (children) => { for (const child of children) pending.push([child, bare]) })
    }
    return breaks
  }
}
