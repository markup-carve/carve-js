import { rendersSlots } from './resolve-views.ts'
import { pushAll, pushReversed } from './arrays.ts'
import {
  type BlockExtensionNode, cloneExpanded, type DocumentNode, forEachSlot, type HeadingNode, type IncludeNode,
  type ImageNode, type InlineExtensionNode, type LinkReferenceDefinitionNode, type Node, type NodeOfType, sourceNode, SOURCE_ORDER,
} from './ast.ts'
import { carryAuthoredList, setStandIn, standIn } from './diagnostics.ts'
import { carryNodeMarks, carrySnippetMarks, DEEP_VIEWS, includeOrigin } from './snippet-marks.ts'
import { headingId, headingTextKey, type Target } from './resolve-targets.ts'
import type { Reference, Resolution, Walk } from './resolve.ts'
import type { NoteReference } from './note-references.ts'

type Extension = BlockExtensionNode | InlineExtensionNode
interface Destination {
  ref: Reference
  headingKey?: string
  href: string | undefined
  tooltip: string | undefined
}

interface PrivateView {
  destinations: Destination[]
  headings: Map<HeadingNode, string>
}

const PRIVATE = new WeakMap<Resolution, PrivateView>()

// Temporary destinations never touch the public tree, even when a renderer freezes its input.
const READ_ONLY = new Map<Reference, Destination>()

/** C2-N-054: the definition that resolution chose for `ref`, or undefined where it found none or a heading. */
export function definitionOf(resolution: Resolution, ref: Reference): LinkReferenceDefinitionNode | undefined {
  if (ref.key === undefined) return undefined
  return resolution.definitionOf.get(rendererOrigin(ref)) ?? resolution.definitions.get(ref.key)
}

export function renderDestination(ref: Reference): Destination {
  return READ_ONLY.get(ref) ?? destination(ref)
}

function destination(ref: Reference): Destination {
  return { ref, href: ref.type === 'link' ? ref.href : ref.src, tooltip: ref.tooltip }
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

/** A parsed tree resolves in place. Each renderer needs its own active destinations on every call. */
export function detachFallbacks(walk: Walk, targets: ReadonlyMap<Reference, Target>, headingKey: (key: string) => string): void {
  const headings = new Map<HeadingNode, string>()
  const destinations = Array.from(new Set(walk.references), ref => {
    const saved = destination(ref)
    if (ref.type === 'link' && ref.key !== undefined && ref.refForm !== 'shortcut' &&
      targets.get(ref)?.type !== 'link_reference_definition') {
      // Preserve the typography of this resolution even when rendering or diffing it later.
      if (headings.size === 0) for (const heading of walk.headings) headings.set(heading, headingTextKey(heading))
      if (headings.size) saved.headingKey = headingKey(ref.key)
    }
    return saved
  })
  PRIVATE.set(walk.resolution, { destinations, headings })
  walk.privateRefs?.forEach(clear)
}

/** Keep the original node as the key for its scoped definition, also during document transforms. */
export function withFallbacks<T>(resolution: Resolution, run: () => T): T {
  const view = PRIVATE.get(resolution)
  if (view === undefined) return run()
  // The chosen headings belong to this resolution, but their IDs can change on a shared parse.
  const headings = new Map<string, HeadingNode>()
  for (const [heading, key] of view.headings) {
    if (key !== '' && !headings.has(key) && headingId(heading) !== undefined) headings.set(key, heading)
  }
  const overlays = new Map<Reference, Destination | undefined>()
  try {
    for (const saved of view.destinations) {
      const target = currentTarget(saved, headings)
      const current = renderDestination(target.ref)
      if (current.href === target.href && current.tooltip === target.tooltip) continue
      overlays.set(target.ref, READ_ONLY.get(target.ref))
      READ_ONLY.set(target.ref, target)
    }
    return run()
  } finally {
    restoreOverlays(overlays)
  }
}

function currentTarget(saved: Destination, headings: ReadonlyMap<string, HeadingNode>): Destination {
  if (saved.headingKey === undefined) return saved
  const heading = headings.get(saved.headingKey)
  const id = heading === undefined ? undefined : headingId(heading)
  return { ...saved, href: id === undefined ? undefined : '#' + id }
}

function restoreOverlays(overlays: ReadonlyMap<Reference, Destination | undefined>): void {
  for (const [ref, saved] of overlays) {
    if (saved === undefined) READ_ONLY.delete(ref)
    else READ_ONLY.set(ref, saved)
  }
}

const FAILED_FALLBACK = new WeakSet<Node>()

export function unresolvedFallback(node: Node): boolean {
  return FAILED_FALLBACK.has(node)
}

/** C2-X-050: hide projected identities for the duration of a failed renderer's fallback. */
export function unresolveFallback(node: Extension): () => void {
  const overlays = new Map<Reference, Destination | undefined>()
  const hidden: Node[] = []
  const pending: Node[] = [...(node.fallback ?? node.children)]
  for (const child of pending) {
    if (FAILED_FALLBACK.has(child)) continue
    FAILED_FALLBACK.add(child)
    hidden.push(child)
    if ((child.type === 'link' || child.type === 'image') && child.key !== undefined) {
      overlays.set(child, READ_ONLY.get(child))
      READ_ONLY.set(child, { ref: child, href: undefined, tooltip: undefined })
    }
    forEachSlot(child, children => pushAll(pending, children))
  }
  return () => {
    restoreOverlays(overlays)
    for (const child of hidden) FAILED_FALLBACK.delete(child)
  }
}

// A transform may retain the same fallback between parses. Keep only a
// document token so that an extension cache cannot keep the parse alive.
const OWNERS = new WeakMap<DocumentNode, symbol>()
const REFERENCE_OWNER = new WeakMap<Reference | NoteReference, symbol>()

/** Two different claims can reuse the same reference. Find every shared destination after expansion. */
export function isolateFallbacks(document: DocumentNode): void {
  if (document.extensions === undefined) return
  const order: Node[] = [document]
  const owner = OWNERS.get(document) ?? Symbol()
  OWNERS.set(document, owner)
  const seen = new Set<Node>()
  const paths = new Set<Node>()
  for (const node of order) {
    if (node.type === 'footnote_ref' || node.type === 'inline_footnote' ||
      ((node.type === 'link' || node.type === 'image') && node.key !== undefined)) {
      const prior = REFERENCE_OWNER.get(node)
      if (seen.has(node) || (prior && prior !== owner)) paths.add(node)
      else REFERENCE_OWNER.set(node, owner)
      seen.add(node)
    }
    forEachSlot(node, children => pushAll(order, children))
  }
  if (paths.size === 0) return
  markParents(order, paths)
  isolateMarkedSlots(document, paths)
  ISOLATED.add(document)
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
    if (node.type === 'block_extension' || node.type === 'inline_extension') isolateSlots(node, paths, document.extensions)
    else forEachSlot(node, children => pushAll(order, children))
  }
}

// A successful renderer can return the fallback of a claim that reused its body.
// Its separated ancestors still stand for the headings, notes and tables of that body.
const ISOLATED = new WeakSet<DocumentNode>()
interface Counterpart { claim: Extension, original: Node }
const COUNTERPART = new WeakMap<Node, Counterpart>()
const SHARED_BODY = new WeakSet<Extension>()

class SlotOccurrences {
  private readonly copies = new Map<Node, { active: Node[], next: number }>()

  add(source: Node, node: Node): void {
    const group = this.copies.get(source)
    if (group === undefined) this.copies.set(source, { active: [node], next: 0 })
    else group.active.push(node)
  }

  take(copy: Node): Node | undefined {
    const group = this.copies.get(sourceNode(copy))
    return group?.active[group.next++]
  }
}

// A renderer of an enclosing claim selects nested slots too (C2-X-032).
// Their core copies may sit under an ordinary div in the enclosing fallback.
function* copiedDescendants(children: readonly Node[], declarations: DocumentNode['extensions']):
  Generator<Node, void, void> {
  const pending = [...children].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (sourceNode(node) === node) continue
    yield node
    const parts: Node[] = []
    forEachSlot(node, (nodes, step) => {
      if (step !== 'fallback') pushAll(parts, nodes)
    }, SOURCE_ORDER, declarations)
    pushReversed(pending, parts)
  }
}

function pairCopies(root: Extension, declarations: DocumentNode['extensions']): void {
  const claims = new Set([root])
  for (const claim of claims) {
    const active = new SlotOccurrences()
    const fallback: Node[] = []
    forEachSlot(claim, (children, step) => {
      for (const node of copiedDescendants(children, declarations)) {
        if (node.type === 'block_extension' || node.type === 'inline_extension') claims.add(node)
        const source = sourceNode(node)
        if (node.type === 'link' || node.type === 'image') continue
        if (step === 'fallback') fallback.push(node)
        else active.add(source, node)
      }
    }, SOURCE_ORDER, declarations)
    for (const copy of fallback) {
      const original = active.take(copy)
      if (original?.type !== copy.type) continue
      COUNTERPART.set(copy, { claim, original })
      SHARED_BODY.add(claim)
      SHARED_BODY.add(root)
    }
  }
}

function isolateSlots(node: Extension, paths: ReadonlySet<Node>, declarations: DocumentNode['extensions']): void {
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
  pairCopies(node, declarations)
}

function isolateList<T extends Node>(list: T[], paths: ReadonlySet<Node>): T[] {
  if (!list.some(child => paths.has(child))) return list
  const copy = cloneExpanded(list, paths)
  carryNodeMarks(list, copy, carryAuthoredList)
  return copy
}

export interface IncludePlace { node: IncludeNode, parent: IncludeNode | null }

/** C2-N-092: a forward lookup must use the note objects the selected view will visit. */
export function includeParents(walk: Walk): Map<IncludeNode, IncludePlace> {
  const places = new Map<IncludeNode, IncludePlace>()
  const selected = new Map<IncludeNode, IncludePlace>()
  const pending: [Node, IncludeNode | null, boolean, boolean][] = [[walk.document, null, false, true]]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, parent, outer, active] = entry
    if (node.type === 'include') {
      const key = includeOrigin(node)
      const place = { node, parent }
      if (active) selected.set(node, place)
      if (active || !places.has(key)) places.set(key, place)
    }
    const extension = node.type === 'block_extension' || node.type === 'inline_extension'
    const rendered = extension ? rendersSlots(node, walk, outer) : outer
    forEachSlot(node, (nodes, step) => {
      const selected = active && (!extension || (step !== 'fallback') === rendered)
      for (const child of nodes) pending.push([child, node.type === 'include' ? node : parent, rendered, selected])
    }, undefined, walk.declarations)
  }
  for (const [node, place] of selected) places.set(node, place)
  return places
}

/** Transforms compare their input to this view and may retain its descendants. */
export function transformView({ document, resolution }: Pick<Walk, 'document' | 'resolution'>): DocumentNode {
  if (READ_ONLY.size === 0 && !ISOLATED.has(document)) return document
  const copy = cloneExpanded(document)
  carryTransformMarks(document, copy, resolution)
  if (DEEP_VIEWS.has(document)) DEEP_VIEWS.add(copy)
  return copy
}

// Each transform owns a new tree. Reconnect a fallback only to an active copy
// in that same tree, even when the fallback was visited first.
export function carryTransformMarks(view: DocumentNode, copy: DocumentNode, project?: Resolution): void {
  if (ISOLATED.has(view)) ISOLATED.add(copy)
  if (!project && view.extensions === undefined) return carrySnippetMarks(view, copy)
  const copies = new Map<Node, Node>()
  const pairs: [Node, Counterpart][] = []
  carrySnippetMarks(view, copy, (from, to) => {
    if (project) applyDestinations(from, to, false)
    from.forEach((node, at) => {
      const target = to[at]
      if (!target || target.type !== node.type) return
      if ((node.type === 'block_extension' || node.type === 'inline_extension') && SHARED_BODY.has(node) &&
        (target.type === 'block_extension' || target.type === 'inline_extension')) SHARED_BODY.add(target)
      const active = COUNTERPART.get(node)
      if (active) pairs.push([target, active])
      if (!copies.has(node)) copies.set(node, target)
    })
  })
  for (const [fallback, { claim, original }] of pairs) {
    const target = copies.get(original)
    const owner = copies.get(claim)
    if (!target || (owner?.type !== 'block_extension' && owner?.type !== 'inline_extension')) continue
    COUNTERPART.set(fallback, { claim: owner, original: target })
    if (project?.renderedClaims?.has(claim)) projectIdentity(target, fallback)
  }
}

/** The slot node that `node`, in the fallback of `claim`, stands for. */
export function fallbackCounterpart(node: Node, claim: Node): Node | undefined {
  const active = COUNTERPART.get(node)
  return active?.claim === claim ? active.original : undefined
}

export function connectFallback(node: Node, claim: Extension, original: Node): void {
  COUNTERPART.set(node, { claim, original })
}

/** A block image can acquire its paragraph attributes on a fresh object. */
export function copyDestination(from: ImageNode, to: ImageNode): void {
  ORIGINAL.set(to, rendererOrigin(from))
  projectDestination(from, to)
}

function projectDestination<T extends Reference>(from: T, to: NoInfer<T>): void {
  const target = READ_ONLY.get(from)
  if (target === undefined) return
  clear(to)
  restore({ ...target, ref: to })
}

// Only identity-based lookups follow the origin. Render the content the callback actually returned.
const ORIGINAL = new WeakMap<Node, Node>()

export function rendererView(node: Extension): Extension {
  if (READ_ONLY.size === 0 && !SHARED_BODY.has(node)) return node
  const order: Node[] = [node]
  const paths = new Set<Node>()
  for (const child of order) {
    if (COUNTERPART.has(child) || ((child.type === 'link' || child.type === 'image') && READ_ONLY.has(child))) paths.add(child)
    forEachSlot(child, children => pushAll(order, children))
  }
  if (paths.size === 0) return node
  markParents(order, paths)
  const copy = cloneExpanded([node], paths)
  carryNodeMarks([node], copy, applyDestinations)
  return copy[0]!
}

function applyDestinations(from: readonly Node[], to: readonly Node[], renderer = true): void {
  from.forEach((node, at) => {
    const copy = to[at]
    if (copy === undefined || node === copy || copy.type !== node.type) return
    if (renderer) {
      projectOrigin(node, copy)
      setStandIn(copy, standIn(node))
    }
    if (node.type === 'link' && copy.type === 'link') projectDestination(node, copy)
    if (node.type === 'image' && copy.type === 'image') projectDestination(node, copy)
  })
}

function projectOrigin(node: Node, copy: Node): void {
  const active = COUNTERPART.get(node)?.original
  ORIGINAL.set(copy, rendererOrigin(active ?? node))
  if (active) projectIdentity(active, copy)
}

function projectSpans(active: Node, copy: Node): void {
  if (active.type !== 'table_cell' || copy.type !== 'table_cell') return
  for (const key of ['colspan', 'rowspan'] as const) {
    if (active[key] === undefined) delete copy[key]
    else copy[key] = active[key]
  }
}

function projectIdentity(active: Node, copy: Node): void {
  if (active.type === 'heading' && copy.type === 'heading') {
    if (active.generatedId === undefined) delete copy.generatedId
    else copy.generatedId = active.generatedId
  }
  projectSpans(active, copy)
  if ((active.type === 'inline_footnote' || active.type === 'footnote_ref') && copy.type === active.type) {
    if (active.number === undefined) delete copy.number
    else copy.number = active.number
  }
}

/** A renderer may nest a private reference inside a newly created wrapper. */
export function rendererOrigin<T extends Node>(node: T): NodeOfType[T['type']]
export function rendererOrigin(node: Node): Node {
  return ORIGINAL.get(node) ?? node
}
