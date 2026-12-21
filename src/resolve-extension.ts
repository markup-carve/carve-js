import { pushReversed } from './arrays.ts'
import { type BlockExtensionNode, forEachSlot, type InlineExtensionNode, type Node } from './ast.ts'
import type { Reference } from './resolve.ts'

const INACTIVE_FALLBACK_REFS = new WeakMap<BlockExtensionNode | InlineExtensionNode, Reference[]>()

/** C2-X-050: write failed renderer fallbacks with unresolved references, then restore the render view. */
export function unresolveFallback(node: BlockExtensionNode | InlineExtensionNode): () => void {
  const refs = INACTIVE_FALLBACK_REFS.get(node) ?? []
  const saved = refs.map((ref) => ({ ref, href: ref.type === 'link' ? ref.href : ref.src, tooltip: ref.tooltip }))
  for (const ref of refs) {
    if (ref.type === 'link') delete ref.href
    else delete ref.src
    delete ref.tooltip
  }
  return () => {
    for (const { ref, href, tooltip } of saved) {
      if (ref.type === 'link') { if (href === undefined) delete ref.href; else ref.href = href }
      else if (href !== undefined) ref.src = href
      if (tooltip === undefined) delete ref.tooltip
      else ref.tooltip = tooltip
    }
  }
}

/** C2-A-135: drop results from a prior resolution, including those on an engine-created tree. */
export function clearInactiveReferences(owner: BlockExtensionNode | InlineExtensionNode, nodes: readonly Node[],
  fallback: boolean): void {
  const refs: Reference[] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) {
      if (node.type === 'link') delete node.href
      else delete node.src
      delete node.tooltip
      // An extension may reuse its renderer children in the fallback. They will resolve in the active walk.
      if (fallback) refs.push(node)
    }
    forEachSlot(node, (children) => pushReversed(pending, children))
  }
  if (fallback) INACTIVE_FALLBACK_REFS.set(owner, refs)
}
