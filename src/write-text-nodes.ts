// The text nodes below a node; a leaf module, so the writer's repair modules can share it.
import { pushReversed } from './arrays.ts'
import { childNodes, isInlineParent, type Node, type TextNode } from './ast.ts'

/** The text nodes below `node`; `content` gives ruby pair text too, which only brackets reach (C2-A-175). */
export function textsBelow(node: Node, content: (node: Node) => readonly Node[] = childNodes): TextNode[] {
  const texts: TextNode[] = []
  collectTexts(node, content, texts)
  return texts
}

/** Adds to one list for the whole subtree: a list per level copies the texts of a deep nest once per level. */
function collectTexts(node: Node, content: (node: Node) => readonly Node[], texts: TextNode[]): void {
  for (const child of content(node)) {
    if (child.type === 'text') texts.push(child)
    else collectTexts(child, content, texts)
  }
}

/** The last text node below `node`, or `node` itself where it is one. */
export function lastText(node: Node | undefined): TextNode | null {
  let at = node
  for (;;) {
    if (at === undefined) return null
    if (at.type === 'text') return at
    const children = childNodes(at)
    at = children[children.length - 1]
  }
}

/** The leaf blocks below `nodes`, in document order. */
export function leafBlocks(nodes: readonly Node[]): Node[] {
  const leaves: Node[] = []
  const pending = [...nodes].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isInlineParent(node)) leaves.push(node)
    else pushReversed(pending, childNodes(node))
  }
  return leaves
}
