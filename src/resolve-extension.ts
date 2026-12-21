import { pushAll, pushReversed } from './arrays.ts'
import {
  type BlockExtensionNode, cloneExpanded, type DocumentNode, forEachSlot, type IncludeNode, type InlineExtensionNode, type Node,
} from './ast.ts'
import { carryAuthoredList } from './diagnostics.ts'
import { carryNodeMarks, includeOrigin } from './snippet-marks.ts'
import type { Reference, Resolution, Walk } from './resolve.ts'

type Extension = BlockExtensionNode | InlineExtensionNode
interface Destination {
  ref: Reference
  href: string | undefined
  tooltip: string | undefined
}

const FALLBACKS = new WeakMap<Extension, Reference[]>()
const PRIVATE = new WeakMap<Resolution, Destination[]>()

// Renderers may receive a frozen staged view. Its private destinations live only for this call.
const READ_ONLY = new Map<Reference, Destination>()

export function renderDestination(ref: Reference): Destination {
  return READ_ONLY.get(ref) ?? destination(ref)
}

function destination(ref: Reference): Destination {
  return { ref, href: ref.type === 'link' ? ref.href : ref.src, tooltip: ref.tooltip }
}

function detach(ref: Reference): Destination {
  const saved = destination(ref)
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

/** A parsed tree resolves in place. Each renderer needs its own active destinations on every call. */
export function detachFallbacks(resolution: Resolution, all: readonly Reference[], refs?: readonly Reference[]): void {
  if (all.length > 0) PRIVATE.set(resolution, Array.from(new Set(all), destination))
  refs?.forEach(clear)
}

/** Keep the original node as the key for its scoped definition, also during document transforms. */
export function withFallbacks<T>(resolution: Resolution, run: () => T): T {
  const targets = PRIVATE.get(resolution)
  if (targets === undefined) return run()
  const previous: Destination[] = []
  const overlays = new Map<Reference, Destination | undefined>()
  PRIVATE.delete(resolution)
  try {
    for (const target of targets) {
      if (!Object.isExtensible(target.ref)) {
        overlays.set(target.ref, READ_ONLY.get(target.ref))
        READ_ONLY.set(target.ref, target)
        continue
      }
      const current = destination(target.ref)
      if (current.href === target.href && current.tooltip === target.tooltip) continue
      clear(target.ref)
      previous.push(current)
      restore(target)
    }
    return run()
  } finally {
    PRIVATE.set(resolution, targets)
    restoreOverlays(overlays)
    for (const saved of previous) {
      clear(saved.ref)
      restore(saved)
    }
  }
}

function restoreOverlays(overlays: ReadonlyMap<Reference, Destination | undefined>): void {
  for (const [ref, saved] of overlays) {
    if (saved === undefined) READ_ONLY.delete(ref)
    else READ_ONLY.set(ref, saved)
  }
}

/** C2-X-050: a renderer failure writes an unresolved fallback, even in a private render view. */
export function unresolveFallback(node: Extension): () => void {
  const saved: Destination[] = []
  const overlays = new Map<Reference, Destination | undefined>()
  for (const ref of FALLBACKS.get(node) ?? []) {
    if (Object.isExtensible(ref)) saved.push(detach(ref))
    else {
      overlays.set(ref, READ_ONLY.get(ref))
      READ_ONLY.set(ref, { ref, href: undefined, tooltip: undefined })
    }
  }
  return () => {
    restoreOverlays(overlays)
    saved.forEach(restore)
  }
}

/** Two different claims can reuse the same reference. Find every shared destination after expansion. */
export function isolateFallbacks(document: DocumentNode): void {
  if (document.extensions === undefined) return
  const order: Node[] = [document]
  const seen = new Set<Node>()
  const paths = new Set<Node>()
  for (const node of order) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) {
      if (seen.has(node)) paths.add(node)
      seen.add(node)
    }
    forEachSlot(node, children => pushAll(order, children))
  }
  if (paths.size === 0) return
  markParents(order, paths)
  isolateMarkedSlots(document, paths)
}

function markParents(order: Node[], paths: Set<Node>): void {
  // Children come before parents in reverse order, even for deeply expanded snippets.
  for (let node = order.pop(); node !== undefined; node = order.pop()) {
    forEachSlot(node, children => {
      if (children.some(child => paths.has(child))) paths.add(node)
    })
  }
}

/** An outer slot copy already separates every nested occurrence. Copy only after discovering all paths. */
function isolateMarkedSlots(document: DocumentNode, paths: ReadonlySet<Node>): void {
  const order: Node[] = [document]
  for (const node of order) {
    if (!paths.has(node)) continue
    if (node.type === 'block_extension' || node.type === 'inline_extension') isolateSlots(node, paths)
    else forEachSlot(node, children => pushAll(order, children))
  }
}

function isolateSlots(node: Extension, paths: ReadonlySet<Node>): void {
  if (node.type === 'block_extension') {
    node.children = isolateList(node.children, paths)
    node.fallback = isolateList(node.fallback, paths)
  } else {
    node.children = isolateList(node.children, paths)
    if (node.fallback !== undefined) node.fallback = isolateList(node.fallback, paths)
  }
  if (node.slots !== undefined) {
    node.slots = Object.fromEntries(Object.entries(node.slots).map(([key, children]) => [key, isolateList(children, paths)]))
  }
}

function isolateList<T extends Node>(list: T[], paths: ReadonlySet<Node>): T[] {
  if (!list.some(child => paths.has(child))) return list
  const copy = cloneExpanded(list, paths)
  carryNodeMarks(list, copy, carryAuthoredList)
  return copy
}

export function rendersSlots(node: BlockExtensionNode | InlineExtensionNode, walk: Walk, outer: boolean): boolean {
  const renderer = walk.renderers[node.name]
  const admitted = node.type === 'block_extension' ? walk.admitted.block : walk.admitted.inline
  return outer || (renderer !== undefined && renderer.version === node.version && admitted)
}

export interface IncludePlace { node: IncludeNode, parent: IncludeNode | null }

/** C2-N-092: a forward lookup must use the note objects the selected view will visit. */
export function includeParents(walk: Walk): Map<Node, IncludePlace> {
  const places = new Map<Node, IncludePlace>()
  const pending: [Node, IncludeNode | null, boolean, boolean][] = [[walk.document, null, false, true]]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, parent, outer, active] = entry
    if (node.type === 'include') {
      const key = includeOrigin(node)
      if (active || !places.has(key)) places.set(key, { node, parent })
    }
    const extension = node.type === 'block_extension' || node.type === 'inline_extension'
    const rendered = extension ? rendersSlots(node, walk, outer) : outer
    forEachSlot(node, (nodes, step) => {
      const selected = active && (!extension || (step !== 'fallback') === rendered)
      for (const child of nodes) pending.push([child, node.type === 'include' ? node : parent, rendered, selected])
    }, undefined, walk.declarations)
  }
  return places
}

// Frozen references cannot receive the temporary fields that the renderer reads directly.
// Map returned content back to its original nodes for resolution, source positions and note ids.
const ORIGINAL = new WeakMap<Node, Node>()

export function rendererView(node: Extension): Extension {
  if (READ_ONLY.size === 0) return node
  const order: Node[] = [node]
  const paths = new Set<Node>()
  for (const child of order) {
    if ((child.type === 'link' || child.type === 'image') && READ_ONLY.has(child)) paths.add(child)
    forEachSlot(child, children => pushAll(order, children))
  }
  if (paths.size === 0) return node
  markParents(order, paths)
  const copy = cloneExpanded([node], paths)
  carryNodeMarks([node], copy, applyDestinations)
  return copy[0]!
}

function applyDestinations(from: readonly Node[], to: readonly Node[]): void {
  from.forEach((node, at) => {
    const copy = to[at]
    if (copy === undefined || node === copy) return
    ORIGINAL.set(copy, node)
    if (node.type !== 'link' && node.type !== 'image') return
    const target = READ_ONLY.get(node)
    if (target === undefined || (copy.type !== 'link' && copy.type !== 'image')) return
    clear(copy)
    restore({ ...target, ref: copy })
  })
}

export function rendererContent(nodes: readonly Node[]): readonly Node[] {
  return READ_ONLY.size === 0 ? nodes : nodes.map(node => ORIGINAL.get(node) ?? node)
}
