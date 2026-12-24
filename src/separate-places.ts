// A document transform may return one node object at several places. Resolution writes ids, note numbers and profile
// changes onto the nodes, so each place gets its own before the view is resolved.
import { type BlockExtensionNode, cloneExpanded, type DocumentNode, forEachSlot, type IncludeNode, type InlineExtensionNode,
  type Node } from './ast.ts'
import { carryTransformMarks, connectFallback, fallbackCounterpart } from './resolve-extension.ts'
import { COPY_SCOPE } from './snippet-marks.ts'

type Extension = BlockExtensionNode | InlineExtensionNode

function isExtension(node: Node): node is Extension {
  return node.type === 'block_extension' || node.type === 'inline_extension'
}

/** A list of the view and its copy, which holds the copies at the same indexes. */
interface ListPair { from: readonly Node[], to: Node[], fallback: boolean }

function listPairs(from: Node, to: Node): ListPair[] {
  const lists: ListPair[] = []
  forEachSlot(from, (nodes, step) => lists.push({ from: nodes, to: [], fallback: step === 'fallback' }))
  let at = 0
  forEachSlot(to, (nodes) => {
    const pair = lists[at++]
    if (pair !== undefined) pair.to = nodes as Node[]
  })
  return lists
}

/** Counts the places of a view and its nodes, which differ where a node stands twice. */
class PlaceCount {
  private readonly seen = new Set<Node>()
  private places = 0
  readonly pending: Node[] = []

  get repeats(): boolean {
    return this.places !== this.seen.size
  }

  readonly enter = (children: readonly Node[]): void => {
    for (const child of children) this.add(child)
  }

  private add(child: Node): void {
    // Resolution writes nothing on a text or a line break without metadata.
    if (child.metadata === undefined && (child.type === 'text' || child.type === 'soft_break')) return
    this.places++
    this.seen.add(child)
    this.pending.push(child)
  }

  /** A block that stands in a slot of an extension and once in its fallback has one place, as in a placed contents list. */
  enterExtension(node: Extension): void {
    forEachSlot(node, (children, step) => {
      if (step !== 'fallback' || !children.some((child) => this.seen.has(child))) return this.enter(children)
      const slots = new Set<Node>(node.children)
      for (const list of Object.values(node.slots ?? {})) for (const child of list) slots.add(child)
      for (const child of children) if (!slots.delete(child)) this.add(child)
    })
  }
}

function repeatsNode(view: DocumentNode): boolean {
  const count = new PlaceCount()
  forEachSlot(view, count.enter)
  for (let node = count.pending.pop(); node !== undefined && !count.repeats; node = count.pending.pop()) {
    if (isExtension(node)) count.enterExtension(node)
    else forEachSlot(node, count.enter)
  }
  return count.repeats
}

/** Calls `visit` for each node of the lists with its copy, in document order; `false` skips what is below it. */
function walkPairs(lists: readonly ListPair[], visit: (from: Node, to: Node, list: Node[], at: number) => boolean): void {
  const pending = lists.map((pair) => ({ ...pair, at: 0 })).reverse()
  for (let frame = pending.at(-1); frame !== undefined; frame = pending.at(-1)) {
    const at = frame.at++
    const from = frame.from[at]
    const to = frame.to[at]
    if (from === undefined || to === undefined) pending.pop()
    else if (visit(from, to, frame.to, at)) {
      for (const pair of listPairs(from, to).reverse()) pending.push({ ...pair, at: 0 })
    }
  }
}

/** The copies of each node in the slots of one extension, in document order. */
class SlotPlaces {
  private readonly places = new Map<Node, { readonly copies: Set<Node>, untaken: Iterator<Node, undefined> }>()

  add(from: Node, to: Node): void {
    let place = this.places.get(from)
    if (place === undefined) {
      const copies = new Set<Node>()
      place = { copies, untaken: copies.values() }
      this.places.set(from, place)
    }
    place.copies.add(to)
  }

  first(from: Node): Node | undefined {
    return this.places.get(from)?.copies.values().next().value
  }

  /** The first copy not taken yet. */
  take(from: Node): Node | undefined {
    return this.places.get(from)?.untaken.next().value
  }
}

/**
 * A fallback that shares a node with the slots of its extension stands for the same heading or note, so it shares the
 * copy at this place too. A node that an earlier resolution separated stays connected to the slots of this place.
 */
function reconnect(from: Extension, to: Extension): void {
  const lists = listPairs(from, to)
  const places = new SlotPlaces()
  walkPairs(lists.filter((pair) => !pair.fallback), (node, copy) => {
    places.add(node, copy)
    return true
  })
  walkPairs(lists.filter((pair) => pair.fallback), (node, copy, list, at) => {
    const active = fallbackCounterpart(node, from)
    const original = active === undefined ? undefined : places.first(active)
    if (original !== undefined) connectFallback(copy, to, original)
    const shared = places.take(node)
    if (shared === undefined) return true
    list[at] = shared
    return false
  })
}

/** C2-N-092: a snippet copy in a repeated include reads the definitions of the include at its own place. */
function rescope(from: IncludeNode, to: IncludeNode): void {
  walkPairs(listPairs(from, to), (node, copy) => {
    if (COPY_SCOPE.get(node) === from) COPY_SCOPE.set(copy, to)
    return true
  })
}

/** The view with an own node at every place, or `view` itself where no node stands twice. */
export function separatePlaces(view: DocumentNode): DocumentNode {
  if (!repeatsNode(view)) return view
  const copy = cloneExpanded(view)
  carryTransformMarks(view, copy)
  const hosts: (() => void)[] = []
  walkPairs(listPairs(view, copy), (from, to) => {
    if (isExtension(from) && from.fallback !== undefined && isExtension(to)) hosts.push(() => { reconnect(from, to) })
    if (from.type === 'include' && to.type === 'include') hosts.push(() => { rescope(from, to) })
    return true
  })
  // Inner extensions first: an outer fallback can share what an inner one connected.
  for (const host of hosts.reverse()) host()
  return copy
}
