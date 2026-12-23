// The view of a tree that resolution visits (C2-X-032): which nodes hold anchors, and their document order.
import { firstAtOrAbove, pushReversed } from './arrays.ts'
import {
  type BlockExtensionNode, captionedFence, childNodes, forEachSlot, type InlineExtensionNode, type Node, SOURCE_ORDER,
} from './ast.ts'
import type { Walk } from './resolve.ts'

/** A node with the state of the walk above it. `active` is false outside the view that resolution visits. */
export interface Viewed { node: Node, rendered: boolean, active: boolean }

type Views = Pick<Walk, 'declarations' | 'renderers' | 'admitted'>
type OrderedViews = Views & Pick<Walk, 'document' | 'resolution' | 'supplied' | 'snippets'>
/** `written` is false in a footnote definition that no reference uses, whose nodes are no targets. */
export interface Place { node: Node, selected: boolean, written: boolean }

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
  // Resolution reads the body of a note and not its metadata. The host writes it, even when its reference came from a renderer.
  if (node.type === 'footnote' || node.type === 'inline_footnote') {
    return childNodes(node).map((child) => ({ node: child, rendered: false, active: viewed.active }))
  }
  // C2-N-074: an expanded include hands its caption to its content. C2-N-090: a snippet definition renders nothing.
  const expanded = node.type === 'include' && node.children !== undefined
  const below: Viewed[] = []
  forEachSlot(node, (nodes, step) => {
    if (expanded && step === 'caption') return
    const active = viewed.active && node.type !== 'snippet_definition'
    for (const child of nodes) below.push({ node: child, rendered: viewed.rendered, active })
  }, SOURCE_ORDER, walk.declarations)
  return below
}

/**
 * The places of `nodes` in document order. `selected` is false in a view that resolution does not visit, where only a note
 * counts that a snippet copy refers to, since the note is then written. The walk goes into the nodes that `enters` admits.
 */
function placesOf(walk: OrderedViews, nodes: ReadonlyMap<Node, number>, enters: (node: Node) => boolean): Place[] {
  const places: Place[] = []
  const pending: (Viewed & Place)[] = [{ node: walk.document, rendered: false, active: true, selected: true, written: true }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next
    // The body of such a note selects its own views again.
    const note = walk.resolution.noteOf.has(node)
    const active = next.active || note
    const selected = next.selected && next.active
    const written = note || next.written && node.type !== 'footnote'
    if (active && nodes.has(node)) places.push({ node, selected, written })
    const below = viewedSlots(walk, { ...next, active }).filter((child) => enters(child.node))
    pushReversed(pending, below.map((child) => ({ ...child, selected, written })))
  }
  return places
}

/**
 * `placesOf` in a walk of the source ranges that hold the nodes. It is null where that walk does not find each node once in
 * the visited view: one without a position, one outside the range of its host, or a node object at several places.
 */
function placesInRanges(walk: OrderedViews, nodes: ReadonlyMap<Node, number>, count: number): Place[] | null {
  if (walk.supplied || walk.snippets || nodes.size < count) return null
  const starts: number[] = []
  for (const { pos } of nodes.keys()) {
    if (pos === undefined || pos.file !== undefined) return null
    starts.push(pos.startOffset)
  }
  starts.sort((a, b) => a - b)
  const places = placesOf(walk, nodes, ({ pos }) =>
    pos === undefined || (starts[firstAtOrAbove(starts, pos.startOffset)] ?? Infinity) <= pos.endOffset)
  const found = new Set(places.flatMap((place) => place.selected ? [place.node] : []))
  return places.length === count && found.size === count ? places : null
}

/** C2-L-011: `nodes` in document order. The walk reaches a footnote body behind the text that refers to it. */
export function inDocumentOrder(walk: OrderedViews, nodes: readonly Node[]): Place[] {
  // A supplied tree may hold one node object at several places.
  const missing = new Map<Node, number>()
  for (const node of nodes) missing.set(node, (missing.get(node) ?? 0) + 1)
  const places = placesInRanges(walk, missing, nodes.length) ?? placesOf(walk, missing, () => true)
  const selected = new Set(places.flatMap((place) => place.selected ? [place.node] : []))
  const ordered: Place[] = []
  for (const place of places) {
    const left = missing.get(place.node) ?? 0
    if (left === 0 || !place.selected && selected.has(place.node)) continue
    ordered.push(place)
    missing.set(place.node, left - 1)
  }
  // An id must never drop out of the comparison, so a node that no view reaches comes last.
  for (const [node, left] of missing) for (let at = 0; at < left; at++) ordered.push({ node, selected: false, written: true })
  return ordered
}
