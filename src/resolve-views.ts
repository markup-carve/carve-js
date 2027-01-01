// The view of a tree that resolution visits (C2-X-032): which nodes hold anchors, and their document order.
import { pushAll, pushReversed } from './arrays.ts'
import {
  type BlockExtensionNode, captionedFence, childNodes, type DirectiveNode, forEachSlot, type InlineExtensionNode, type Node,
  SOURCE_ORDER,
} from './ast.ts'
import type { Walk } from './resolve.ts'

/** A node with the state of the walk above it. `active` is false outside the view that resolution visits. */
export interface Viewed { node: Node, rendered: boolean, active: boolean }

type Views = Pick<Walk, 'declarations' | 'renderers' | 'admitted'>
type OrderedViews = Views & Pick<Walk, 'document' | 'resolution' | 'idLog' | 'noteLogs' | 'unwrittenIds' | 'passedOver'>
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

export function isNotesDirective(node: Node): node is DirectiveNode {
  return node.type === 'directive' && node.kind === 'footnotes'
}

/** C2-H-093: the directive that places the notes, among `blocks` or the ones an expanded include holds there. */
export function firstNotesDirective(blocks: readonly Node[]): DirectiveNode | undefined {
  for (const block of blocks) {
    const found = isNotesDirective(block) ? block : block.type === 'include' ? firstNotesDirective(block.children ?? []) : undefined
    if (found !== undefined) return found
  }
  return undefined
}

/** A note, whose body the walk visits behind the document. */
export function isNote(node: Node): boolean {
  return node.type === 'footnote' || node.type === 'inline_footnote'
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
  if (isNote(node)) {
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
 * The places of `nodes` in `roots`, in document order. `selected` is false in a view that resolution does not visit, where
 * only a note counts that a snippet copy refers to, since the note is then written.
 */
function placesOf(walk: OrderedViews, nodes: ReadonlyMap<Node, number>, roots: readonly Node[], inWritten: boolean): Place[] {
  const places: Place[] = []
  const pending: (Viewed & Place)[] = []
  pushReversed(pending, roots.map((node) => ({ node, rendered: false, active: true, selected: true, written: inWritten })))
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next
    // The body of such a note selects its own views again.
    const note = walk.resolution.noteOf.has(node)
    const active = next.active || note
    const selected = next.selected && next.active
    const written = note || next.written && node.type !== 'footnote'
    if (active && nodes.has(node)) places.push({ node, selected, written })
    pushReversed(pending, viewedSlots(walk, { ...next, active }).map((below) => ({ ...below, selected, written })))
  }
  return places
}

/**
 * The places of `nodes` by the log of the walk, which met them in document order, but the body of each note behind the
 * document. It is null where the log does not give each node once: only the whole tree shows the first place of a node that
 * stands at several, or a note that a snippet copy takes from a view outside the walk.
 */
function loggedPlaces(walk: OrderedViews, nodes: ReadonlyMap<Node, number>): Place[] | null {
  const { idLog, noteLogs, resolution } = walk
  const places: Place[] = []
  const notes = new Set<Node>()
  const pending = [{ at: 0, end: noteLogs.get(null)?.end ?? idLog.length }]
  for (let range = pending.at(-1); range !== undefined; range = pending.at(-1)) {
    const node = range.at < range.end ? idLog[range.at++] : undefined
    if (node === undefined) {
      pending.pop()
      continue
    }
    if (nodes.has(node)) places.push({ node, selected: true, written: node.type !== 'footnote' || resolution.noteOf.has(node) })
    if (!isNote(node)) continue
    if (notes.has(node)) return null
    notes.add(node)
    const body = noteLogs.get(node)
    if (body !== undefined) pending.push({ ...body })
    else pushAll(places, unwrittenPlaces(walk, nodes, node))
  }
  return eachOnce(places, nodes.size) ? places : null
}

/** The places in a definition that no reference uses. The walk met its ids out of order, which matters from two on. */
function unwrittenPlaces(walk: OrderedViews, nodes: ReadonlyMap<Node, number>, definition: Node): Place[] {
  const ids = walk.unwrittenIds.get(definition)
  return ids !== undefined && ids.length < 2 ? ids.map((node) => ({ node, selected: true, written: false }))
    : placesOf(walk, nodes, childNodes(definition), false)
}

function eachOnce(places: readonly Place[], count: number): boolean {
  return places.length === count && new Set(places.flatMap(({ node, selected }) => selected ? [node] : [])).size === count
}

/** C2-L-011: `nodes` in document order. The walk reaches a footnote body behind the text that refers to it. */
export function inDocumentOrder(walk: OrderedViews, nodes: readonly Node[]): Place[] {
  // A supplied tree may hold one node object at several places.
  const missing = new Map<Node, number>()
  for (const node of nodes) missing.set(node, (missing.get(node) ?? 0) + 1)
  const logged = missing.size === nodes.length && !walk.passedOver ? loggedPlaces(walk, missing) : null
  const places = logged ?? placesOf(walk, missing, [walk.document], true)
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
