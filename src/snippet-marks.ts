// What the snippet pass leaves beside the render view for resolution and the renderer (C2-N-092, C2-N-094, C2-H-215).
import { type DocumentNode, type IncludeNode, isNode, type Node, sourceNode } from './ast.ts'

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


function carryNode(from: Node, to: Node, includes: Map<Node, Node>): void {
  if (from.type === 'include') {
    includes.set(from, to)
    includes.set(sourceNode(from), to)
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
export function carrySnippetMarks(view: DocumentNode, copy: DocumentNode): void {
  const budget = SNIPPET_BUDGETS.get(view)
  if (budget === undefined && !MARKED_VIEWS.has(view)) return
  if (budget !== undefined) SNIPPET_BUDGETS.set(copy, budget)
  if (MARKED_VIEWS.has(view)) MARKED_VIEWS.add(copy)
  // The origin of a copy is an include of the view; in the clone it is that include's clone.
  remapOrigins(copy, carryNodeMarks(view, copy))
}

/** A caption fallback stays in the same document, so its include scopes need no remapping. */
export function carryNodeMarks(view: DocumentNode | Node[], copy: DocumentNode | Node[],
  copyList?: (from: readonly Node[], to: readonly Node[]) => void): Map<Node, Node> {
  const pending: [unknown, unknown][] = [[view, copy]]
  const includes = new Map<Node, Node>()
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [from, to] = pair
    if (typeof from !== 'object' || from === null || typeof to !== 'object' || to === null) continue
    if (Array.isArray(from) && Array.isArray(to)) {
      if (copyList !== undefined && from.every(isNode) && to.every(isNode)) copyList(from, to)
      for (let at = 0; at < from.length; at++) pending.push([from[at], to[at]])
      continue
    }
    carryNode(from as Node, to as Node, includes)
    for (const key of Object.keys(from)) pending.push([(from as Record<string, unknown>)[key], (to as Record<string, unknown>)[key]])
  }
  return includes
}

function remapOrigins(copy: DocumentNode, includes: ReadonlyMap<Node, Node>): void {
  if (includes.size === 0) return
  const pending: unknown[] = [copy]
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (typeof value !== 'object' || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item)
      continue
    }
    const origin = COPY_SCOPE.get(value as Node)
    if (origin !== undefined && origin !== null) COPY_SCOPE.set(value as Node, (includes.get(origin) ?? origin) as IncludeNode)
    for (const item of Object.values(value)) pending.push(item)
  }
}

/** The budget the copies of `from` left, for `to`, a new root a transform returned. */
export function carrySnippetBudget(from: DocumentNode, to: DocumentNode): void {
  const budget = SNIPPET_BUDGETS.get(from)
  if (budget !== undefined && !SNIPPET_BUDGETS.has(to)) SNIPPET_BUDGETS.set(to, budget)
}
