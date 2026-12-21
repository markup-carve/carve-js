import { pushReversed } from './arrays.ts'
import { type BlockExtensionNode, cloneExpanded, forEachSlot, type InlineExtensionNode, type Node } from './ast.ts'
import type { Reference, Resolution } from './resolve.ts'

type Extension = BlockExtensionNode | InlineExtensionNode
interface Destination {
  ref: Reference
  href: string | undefined
  tooltip: string | undefined
}

const FALLBACKS = new WeakMap<Extension, Reference[]>()
const PRIVATE = new WeakMap<Resolution, Destination[]>()

function detach(ref: Reference): Destination {
  const saved = { ref, href: ref.type === 'link' ? ref.href : ref.src, tooltip: ref.tooltip }
  clear(ref)
  return saved
}

function clear(ref: Reference): void {
  if (ref.type === 'link') delete ref.href
  else delete ref.src
  delete ref.tooltip
}

function restore({ ref, href, tooltip }: Destination): void {
  if (href !== undefined) {
    if (ref.type === 'link') ref.href = href
    else ref.src = href
  }
  if (tooltip !== undefined) ref.tooltip = tooltip
}

/** C2-A-135: drop results from a prior resolution on inactive renderer content. */
export function clearInactiveReferences(nodes: readonly Node[]): void {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) clear(node)
    forEachSlot(node, (children) => pushReversed(pending, children))
  }
}

/** C2-X-032: a renderer may pass its fallback to the host, but its targets stay off the public tree. */
export function saveFallback(node: Extension, refs: Reference[]): void {
  FALLBACKS.set(node, refs)
}

export function detachFallbacks(resolution: Resolution, refs: readonly Reference[]): void {
  if (refs.length > 0) PRIVATE.set(resolution, refs.map(detach))
}

/** Keep the original node as the key for its scoped definition, also during document transforms. */
export function withFallbacks<T>(resolution: Resolution, run: () => T): T {
  const targets = PRIVATE.get(resolution)
  if (targets === undefined) return run()
  PRIVATE.delete(resolution)
  targets.forEach(restore)
  try {
    return run()
  } finally {
    for (const { ref } of targets) clear(ref)
    PRIVATE.set(resolution, targets)
  }
}

/** C2-X-050: a renderer failure writes an unresolved fallback, even in a private render view. */
export function unresolveFallback(node: Extension): () => void {
  const saved = FALLBACKS.get(node)?.map(detach)
  return () => saved?.forEach(restore)
}

/** Isolate references shared by the two views after expansion, when included references are present too. */
export function isolateFallback(extension: Extension): void {
  if (extension.fallback === undefined || extension.fallback.length === 0) return
  const active = new Set<Node>()
  function references(nodes: readonly Node[]): void {
    for (const node of nodes) {
      if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) active.add(node)
      forEachSlot(node, references)
    }
  }
  forEachSlot(extension, (nodes, step) => { if (step !== 'fallback') references(nodes) })
  if (active.size === 0) return
  const paths = new Set<Node>()
  function collect(node: Node): void {
    if (active.has(node)) paths.add(node)
    forEachSlot(node, children => {
      for (const child of children) {
        collect(child)
        if (paths.has(child)) paths.add(node)
      }
    })
  }
  for (const node of extension.fallback) collect(node)
  if (paths.size > 0) Reflect.set(extension, 'fallback', cloneExpanded(extension.fallback, paths))
}
