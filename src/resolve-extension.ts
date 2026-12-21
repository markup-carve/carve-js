import { pushReversed } from './arrays.ts'
import { type BlockExtensionNode, forEachSlot, type InlineExtensionNode, type Node } from './ast.ts'
import type { Reference } from './resolve.ts'

const INACTIVE_FALLBACK_REFS = new WeakMap<BlockExtensionNode | InlineExtensionNode, Reference[]>()

const NESTED_TARGETS = new WeakMap<Reference, Reference>()

/** Keep the nested host's ordinary fallback targets off the public, inactive tree. */
export function fallbackReference(ref: Reference): Reference {
  const copy = { ...ref }
  NESTED_TARGETS.set(ref, copy)
  return copy
}

function applyTarget(ref: Reference, href?: string, tooltip?: string): void {
  if (ref.type === 'link') {
    if (href === undefined) delete ref.href
    else ref.href = href
  } else if (href === undefined) delete ref.src
  else ref.src = href
  if (tooltip === undefined) delete ref.tooltip
  else ref.tooltip = tooltip
}

/** C2-X-050: a failed renderer writes unresolved references. A missing nested renderer uses its private targets. */
export function selectFallbackReferences(node: BlockExtensionNode | InlineExtensionNode, failed: boolean): (() => void) | undefined {
  const refs = INACTIVE_FALLBACK_REFS.get(node)
  if (refs === undefined || refs.length === 0) return undefined
  const saved = refs.map((ref) => ({ ref, href: ref.type === 'link' ? ref.href : ref.src, tooltip: ref.tooltip }))
  for (const ref of refs) {
    const target = failed ? undefined : NESTED_TARGETS.get(ref)
    applyTarget(ref, target?.type === 'link' ? target.href : target?.src, target?.tooltip)
  }
  return () => {
    for (const { ref, href, tooltip } of saved) applyTarget(ref, href, tooltip)
  }
}

/** C2-A-135: drop results from a prior resolution, including those on an engine-created tree. */
export function clearInactiveReferences(owner: BlockExtensionNode | InlineExtensionNode, nodes: readonly Node[],
  fallback: boolean): void {
  const refs: Reference[] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) {
      applyTarget(node)
      NESTED_TARGETS.delete(node)
      // An extension may reuse its renderer children in the fallback. They will resolve in the active walk.
      if (fallback) refs.push(node)
    }
    forEachSlot(node, (children) => pushReversed(pending, children))
  }
  if (fallback) INACTIVE_FALLBACK_REFS.set(owner, refs)
  else INACTIVE_FALLBACK_REFS.delete(owner)
}
