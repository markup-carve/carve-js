// What the snippet pass leaves beside the render view for resolution and the renderer (C2-N-092, C2-N-094, C2-H-215).
import { type DocumentNode, type IncludeNode, cloneTree, forEachSlot, type Node, sourceNode } from './ast.ts'
import { setStandIn, standIn } from './diagnostics.ts'

/** C2-H-215: what the carriers of one expanded use say. */
export interface SnippetCarrier {
  n: number
  mode: 'inline' | 'block'
  name: string
  include: boolean
  /** The element is a span the use adds only for the carriers. */
  carrierOnly: boolean
}

/** The state of the derived-text budget after the pass, which the renderer goes on from (C2-N-094). */
export interface SnippetBudget {
  budget: number
  left: number
  reported: boolean
}

/** The root nodes of each copy, with the include of its definition (C2-N-092), for resolution. */
export const COPY_SCOPE = new WeakMap<Node, IncludeNode | null>()
/** The element of each expanded use that carries its roundtrip carriers. */
export const SNIPPET_CARRIERS = new WeakMap<Node, SnippetCarrier>()
/** C2-H-215: the `N` of the innermost expanded use around each copied note reference. */
export const SNIPPET_MARKS = new WeakMap<Node, number>()
/** C2-N-095: the definitions of the view the transforms received, followed through every copy of it. */
export const AUTHORED_DEFINITIONS = new WeakSet<Node>()
/** C2-N-095: the definitions a transform added, which enter no registry. */
export const TRANSFORM_DEFINITIONS = new WeakSet<Node>()
/** The views whose definitions are marked, so a copy of one carries the marks. */
export const MARKED_VIEWS = new WeakSet<DocumentNode>()
/** Expanded views deeper than one authored inline content need an iterative copy before the first transform. */
export const DEEP_VIEWS = new WeakSet<DocumentNode>()
/** The budget each expanded document left. */
export const SNIPPET_BUDGETS = new WeakMap<DocumentNode, SnippetBudget>()


// A staged expansion or transform copies the same include separately in each extension slot.
const INCLUDE_ORIGINS = new WeakMap<IncludeNode, IncludeNode>()

export function includeOrigin(node: IncludeNode): IncludeNode {
  const source = INCLUDE_ORIGINS.get(node) ?? sourceNode(node)
  return source.type === 'include' ? source : node
}

export function copyForExpansion(document: DocumentNode): DocumentNode {
  const copy = cloneTree(document)
  if (document.extensions !== undefined) carryNodeMarks(document, copy)
  return copy
}

function carryNode(from: Node, to: Node, includes: Map<IncludeNode, IncludeNode>): void {
  if (from.type === 'include' && to.type === 'include') {
    INCLUDE_ORIGINS.set(to, includeOrigin(from))
    includes.set(from, to)
    includes.set(includeOrigin(from), to)
  }
  const carrier = SNIPPET_CARRIERS.get(from)
  if (carrier !== undefined) SNIPPET_CARRIERS.set(to, carrier)
  const mark = SNIPPET_MARKS.get(from)
  if (mark !== undefined) SNIPPET_MARKS.set(to, mark)
  if (COPY_SCOPE.has(from)) COPY_SCOPE.set(to, COPY_SCOPE.get(from)!)
  if (AUTHORED_DEFINITIONS.has(from)) AUTHORED_DEFINITIONS.add(to)
}

/**
 * Carries the side tables of an expanded view onto `copy`, a clone of it of the same shape, so the nodes a document
 * transform keeps still carry their snippet carriers and note marks (C2-H-215).
 */
export function carrySnippetMarks(view: DocumentNode, copy: DocumentNode,
  copyList?: (from: readonly Node[], to: readonly Node[]) => void): void {
  const budget = SNIPPET_BUDGETS.get(view)
  if (budget === undefined && !MARKED_VIEWS.has(view) && !copyList) return
  if (budget !== undefined) SNIPPET_BUDGETS.set(copy, budget)
  if (MARKED_VIEWS.has(view)) MARKED_VIEWS.add(copy)
  // The origin of a copy is an include of the view; in the clone it is that include's clone.
  remapOrigins(copy, carryNodeMarks(view, copy, copyList))
}

/** A caption fallback stays in the same document, so its include scopes need no remapping. */
export function carryNodeMarks(view: DocumentNode | Node[], copy: DocumentNode | Node[],
  copyList?: (from: readonly Node[], to: readonly Node[]) => void): Map<IncludeNode, IncludeNode> {
  const pending: [readonly Node[], readonly Node[]][] = [[Array.isArray(view) ? view : [view], Array.isArray(copy) ? copy : [copy]]]
  const includes = new Map<IncludeNode, IncludeNode>()
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [from, to] = pair
    copyList?.(from, to)
    from.forEach((node, at) => {
      const target = to[at]
      if (target === undefined || node === target) return
      carryNode(node, target, includes)
      const slots: (readonly Node[])[] = []
      forEachSlot(target, nodes => slots.push(nodes))
      let index = 0
      forEachSlot(node, nodes => pending.push([nodes, slots[index++] ?? []]))
    })
  }
  return includes
}

const ORIGINAL_LISTS = new WeakMap<readonly Node[], readonly Node[]>()

/** The list that `nodes`, a list in a `locatedClone`, is copied from, or `nodes`. */
export function originalList(nodes: readonly Node[]): readonly Node[] {
  return ORIGINAL_LISTS.get(nodes) ?? nodes
}

/** A copy that a renderer may change; a finding on it is located at `node` or the node inside it. */
export function locatedClone<T extends Node>(node: T): T {
  const copy = structuredClone(node)
  carryNodeMarks([node], [copy], (from, to) => {
    ORIGINAL_LISTS.set(to, from)
    from.forEach((origin, at) => {
      const target = to[at]
      if (target !== undefined) setStandIn(target, standIn(origin))
    })
  })
  return copy
}

function remapOrigins(copy: DocumentNode, includes: ReadonlyMap<IncludeNode, IncludeNode>): void {
  if (includes.size === 0) return
  const pending: unknown[] = [copy]
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (typeof value !== 'object' || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item)
      continue
    }
    const origin = COPY_SCOPE.get(value as Node)
    if (origin !== undefined && origin !== null) COPY_SCOPE.set(value as Node, includes.get(origin) ?? origin)
    for (const item of Object.values(value)) pending.push(item)
  }
}

/** The budget the copies of `from` left, for `to`, a new root a transform returned. */
export function carrySnippetBudget(from: DocumentNode, to: DocumentNode): void {
  const budget = SNIPPET_BUDGETS.get(from)
  if (budget !== undefined && !SNIPPET_BUDGETS.has(to)) SNIPPET_BUDGETS.set(to, budget)
}
