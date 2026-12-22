// The text nodes below a node; a leaf module, so the writer's repair modules can share it.
import { childNodes, type Node, type TextNode } from './ast.ts'

/** The text nodes below `node`; `content` gives ruby pair text too, which only brackets reach (C2-A-175). */
export function textsBelow(node: Node, content: (node: Node) => readonly Node[] = childNodes): TextNode[] {
  return content(node).flatMap((child) => (child.type === 'text' ? [child] : textsBelow(child, content)))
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
