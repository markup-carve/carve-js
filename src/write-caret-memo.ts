// C2-I-087, C2-I-089: what the test for the caret pairs behind a pending text note keeps for one write.
import { forEachSlot, type Node } from './ast.ts'

/** What `holdsCaretPair` found, by node, and the hard breaks that are written as a bare line ending (C2-W-080). */
export class CaretPairMemo {
  readonly found = new Map<Node, boolean>()
  private bareBreaks: Set<Node> | null = null
  private readonly roots: readonly Node[]
  private readonly breaksBare: (block: Node) => boolean

  constructor(roots: readonly Node[], breaksBare: (block: Node) => boolean) {
    this.roots = roots
    this.breaksBare = breaksBare
  }

  isBareBreak(node: Node): boolean {
    this.bareBreaks ??= this.findBareBreaks()
    return this.bareBreaks.has(node)
  }

  private findBareBreaks(): Set<Node> {
    const breaks = new Set<Node>()
    const pending: [Node, boolean][] = this.roots.map((root) => [root, false])
    for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
      const [node, inside] = entry
      if (inside && node.type === 'hard_break') breaks.add(node)
      const bare = inside || this.breaksBare(node)
      forEachSlot(node, (children) => { for (const child of children) pending.push([child, bare]) })
    }
    return breaks
  }
}
