import { captionedFence, childNodes, inlineTitleOf, isInlineParent, type Node, writtenCaption } from './ast.ts'

/** A fence parsed without the extension registration still writes the same caption slot (C2-X-082). */
export function sameSlotHost(node: Node, read: Node): boolean {
  return read.type === node.type || (read.type === 'code_block' && captionedFence(node) !== undefined)
}

/** A moved positionless slot can borrow its unique matching sibling, never an arbitrary duplicate. */
export class SourceSiblings {
  private readonly slots = new Map<string, Node | null>()
  private readonly sourceKey: (node: Node) => string
  private readonly positions = new Map<number, Node>()
  private readonly unique = new Map<string, Node | null>()
  private readonly subtrees = new Map<string, Node | null>()

  constructor(nodes: readonly Node[], positionless: boolean, sourceKey: (node: Node) => string) {
    this.sourceKey = sourceKey
    for (const node of nodes) {
      if (node.pos) this.positions.set(node.pos.startOffset, node)
      const key = this.key(node)
      this.unique.set(key, this.unique.has(key) ? null : node)
      if (positionless && nodes.length > 1) this.indexContents(node)
    }
  }

  private indexContents(node: Node): void {
    const subtree = this.sourceKey(node)
    this.subtrees.set(subtree, this.subtrees.has(subtree) ? null : node)
    for (const slot of this.slotKeys(node)) {
      const owner = this.slots.get(slot)
      this.slots.set(slot, owner === undefined || owner === node ? node : null)
    }
  }

  private key(node: Node): string {
    const slot = inlineTitleOf(node) ?? (isInlineParent(node) ? node.children : undefined)
    const name = 'name' in node ? node.name : undefined
    const host = JSON.stringify([node.type, name, 'kind' in node ? node.kind : undefined])
    if (!slot) return host
    return host + this.sourceKey({ type: 'paragraph', children: slot })
  }

  /** A container may move and change independently of its caption, title or body. */
  private *slotKeys(parent: Node): Generator<string> {
    const pending = [parent]
    for (let node = pending.pop(); node; node = pending.pop()) {
      const caption = writtenCaption(node)
      if (caption) pending.push(caption)
      if (node.type === 'block_extension') continue
      if (inlineTitleOf(node)?.length || (isInlineParent(node) && node.children.length)) {
        yield parent.type + '/' + this.key(node)
      }
      if (!isInlineParent(node)) for (const child of childNodes(node)) pending.push(child)
    }
  }

  private survivingSlot(node: Node): Node | undefined {
    let candidate: Node | undefined
    for (const key of this.slotKeys(node)) {
      const owner = this.slots.get(key)
      if (!owner) continue
      if (candidate && candidate !== owner) return undefined
      candidate = owner
    }
    return candidate
  }

  match(node: Node, origin: number, indexed: Node | undefined, sameCount: boolean): Node | undefined {
    const positioned = node.pos && this.positions.get(node.pos.startOffset - origin)
    if (positioned && sameSlotHost(node, positioned)) return positioned
    if (this.subtrees.size) {
      const subtree = this.subtrees.get(this.sourceKey(node))
      if (subtree) return subtree
      const surviving = this.survivingSlot(node)
      if (surviving) return surviving
    }
    const candidate = this.unique.get(this.key(node))
    // Preserve order for unchanged lists. After a deletion two identical slots have no unique source.
    if (candidate === null && !sameCount && isInlineParent(node)) return undefined
    return candidate ?? indexed
  }
}
