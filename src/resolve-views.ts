// The view of a tree that resolution visits (C2-X-032): which nodes hold anchors, and their document order.
import { pushReversed } from './arrays.ts'
import {
  type BlockExtensionNode, captionedFence, forEachSlot, type InlineExtensionNode, type Node, SOURCE_ORDER,
} from './ast.ts'
import type { Walk } from './resolve.ts'

/** A node with the state of the walk above it. `active` is false outside the view that resolution visits. */
export interface Viewed { node: Node, rendered: boolean, active: boolean }

type Views = Pick<Walk, 'declarations' | 'renderers' | 'admitted'>

export function rendersSlots(node: BlockExtensionNode | InlineExtensionNode, walk: Views, outer: boolean): boolean {
  const renderer = walk.renderers[node.name]
  const admitted = node.type === 'block_extension' ? walk.admitted.block : walk.admitted.inline
  return outer || (renderer !== undefined && renderer.version === node.version && admitted)
}

function isExtension(node: Node): node is BlockExtensionNode | InlineExtensionNode {
  return node.type === 'block_extension' || node.type === 'inline_extension'
}

function extensionSlots(walk: Views, viewed: Viewed, node: BlockExtensionNode | InlineExtensionNode): Viewed[] {
  const below: Viewed[] = []
  const fence = captionedFence(node)
  const rendered = rendersSlots(node, walk, viewed.rendered)
  const plain = node.type === 'inline_extension' && !node.name.includes('.')
  forEachSlot(node, (nodes, step) => {
    const fallback = step === 'fallback'
    const shown = plain ? step === 'children' : fallback !== rendered && !(fallback && fence !== undefined)
    for (const child of nodes) below.push({ node: child, rendered, active: viewed.active && shown })
  }, SOURCE_ORDER, walk.declarations)
  // C2-X-082: the node hosts the caption of the fence it claimed in both views.
  if (fence !== undefined) below.push({ node: fence.caption, rendered, active: viewed.active })
  return below
}

/** The nodes below `viewed`, in document order (C2-L-011). A node of an inactive view stays inactive below. */
export function viewedSlots(walk: Views, viewed: Viewed): Viewed[] {
  const { node } = viewed
  if (isExtension(node)) return extensionSlots(walk, viewed, node)
  // The host writes a note, even when its reference came from a renderer.
  const rendered = node.type !== 'footnote' && node.type !== 'inline_footnote' && viewed.rendered
  // C2-N-074: an expanded include hands its caption to its content. C2-N-090: a snippet definition renders nothing.
  const expanded = node.type === 'include' && node.children !== undefined
  const below: Viewed[] = []
  forEachSlot(node, (nodes, step) => {
    if (expanded && step === 'caption') return
    const active = viewed.active && node.type !== 'snippet_definition'
    for (const child of nodes) below.push({ node: child, rendered, active })
  }, SOURCE_ORDER, walk.declarations)
  return below
}

/** C2-L-011: `nodes` in document order. The walk reaches a footnote body behind the text that refers to it. */
export function inDocumentOrder(walk: Views & Pick<Walk, 'document' | 'resolution'>, nodes: readonly Node[]): Node[] {
  // A supplied tree may hold one node object at several places.
  const missing = new Map<Node, number>()
  for (const node of nodes) missing.set(node, (missing.get(node) ?? 0) + 1)
  const ordered: Node[] = []
  const pending: Viewed[] = [{ node: walk.document, rendered: false, active: true }]
  for (let next = pending.pop(); next !== undefined && ordered.length < nodes.length; next = pending.pop()) {
    // A snippet copy can refer to a note in a view outside the walk, and the note is then written.
    const active = next.active || walk.resolution.noteOf.has(next.node)
    const left = missing.get(next.node) ?? 0
    if (active && left > 0) {
      ordered.push(next.node)
      missing.set(next.node, left - 1)
    }
    pushReversed(pending, viewedSlots(walk, { ...next, active }))
  }
  // An id must never drop out of the comparison, so a node that no view reaches comes last.
  for (const [node, left] of missing) for (let at = 0; at < left; at++) ordered.push(node)
  return ordered
}
