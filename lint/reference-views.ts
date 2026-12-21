import { forEachSlot, type Node } from '../src/ast.ts'
import { pushReversed } from '../src/arrays.ts'
import type { Reference } from '../src/resolve.ts'

/** C2-X-032: lint sees both copies of the same source, but only the active view has destinations. */
export class ReferenceViews {
  private results?: Map<string, Reference>
  private readonly document: Node
  readonly xrefIds: ReadonlySet<string>

  constructor(document: Node, ids: ReadonlySet<string> | undefined) {
    this.document = document
    this.xrefIds = new Set([...(ids ?? [])].map((id) => id.normalize('NFC')))
  }

  forLint(node: Node): Node {
    if (node.type === 'xref' && node.href === undefined && this.xrefIds.has(node.key.normalize('NFC'))) {
      return { ...node, href: `#${node.key}` }
    }
    if (node.type !== 'link' && node.type !== 'image') return node
    if (node.key === undefined || destination(node) !== undefined) return node
    if (this.document.type !== 'document' || this.document.extensions === undefined) return node
    return (this.results ??= this.index()).get(span(node)) ?? node
  }

  private index(): Map<string, Reference> {
    const results = new Map<string, Reference>()
    const pending = [this.document]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if ((node.type === 'link' || node.type === 'image') && node.key !== undefined &&
        node.pos !== undefined && destination(node) !== undefined) results.set(span(node), node)
      forEachSlot(node, (children) => pushReversed(pending, children))
    }
    return results
  }
}

function destination(node: Reference): string | undefined {
  return node.type === 'link' ? node.href : node.src
}

function span(node: Reference): string {
  return `${node.pos?.file ?? ''}:${node.pos?.startOffset}:${node.pos?.endOffset}:${node.type}:${node.key}`
}
