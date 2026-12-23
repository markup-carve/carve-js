// C2-X-036: which copy of an extension the renderers wrote, and where, told by the nodes they returned.
import { pushAll, pushReversed } from './arrays.ts'
import { type BlockExtensionNode, forEachSlot, type InlineExtensionNode, isQualifiedExtension, type Node } from './ast.ts'
import { type Diagnostic, standIn } from './diagnostics.ts'
import type { Left, MadePlace } from './profile-losses.ts'
import { rendererOrigin } from './resolve-extension.ts'
import { originalList } from './snippet-marks.ts'

export type Extension = BlockExtensionNode | InlineExtensionNode

/** One list of an extension node on the way down to a node. */
export interface ExtensionView {
  above: ExtensionView | null
  extension: Extension
  /** `children`, `fallback` or `slots/` and a name. */
  step: string
  /** Where the walk met the extension. */
  start: number
}

/** The place of a node in an output: its place in the walk, behind that of each returned node around it. */
export type OutputPlace = readonly number[]

/** What the renderers of the extension nodes returned, kept by the render. */
export class RenderedExtensions {
  private readonly rendered = new Map<Node, RenderedExtension>()
  /** The earlier calls for an extension that stands several times; `rendered` holds the last one. */
  private repeated: RenderedExtension[] = []
  /** The returned nodes; null holds the place of an empty list or of an element with entries, and that of a discarded node. */
  private readonly returned: (Node | null)[] = []
  /** The renderer call that returned each of them. */
  private readonly returnedBy: Caller[] = []
  private calls = 0
  private current: Caller | null = null
  /** The calls whose result the output holds. */
  private callers: Caller[] = []
  private callersOf: ReadonlyMap<Node, readonly Caller[]> | undefined
  /** The call that read each extension the walk met, by the place where it met it. */
  private readonly callerAt = new Map<number, Caller | undefined>()
  private readonly metCalls = new Map<Node, number>()
  private readonly inFallbacks = new Set<ExtensionView>()
  private handed: HandedList[] = []
  /** The nodes the output holds, each with its first place there. */
  private output: ReadonlyMap<Node, OutputPosition> | undefined
  /** The nodes a renderer copied itself, each with the node it stands for; such a copy may be frozen. */
  private readonly copies = new Map<Node, Node>()
  /** The returned nodes that a renderer made or changed. */
  private readonly made = new Set<Node>()
  private readonly madePlaces = new Map<Node, MadePlace>()
  /** The place of each returned node, and the first place behind them. */
  private readonly starts: number[] = []
  private reached = 0
  /** The place of each list a renderer returned, by the node that holds it and the name of the list there. */
  private lists: ReadonlyMap<Node, ReadonlyMap<string, readonly number[]>> | undefined
  /** The index among the returned nodes of each element a renderer made. */
  private readonly elements = new Map<Diagnostic, number>()
  private readonly slotPlaces = new Map<Extension, Set<number>>()
  /** The places of each node by the renderer call that returned them, from the first place on. */
  private readonly byRenderer = new Map<OutputPosition, Map<Caller, number[]>>()
  private readonly lossVisits = new Visits()
  private readonly entryVisits = new Visits()
  private readonly nearest = new Map<readonly Node[], Map<Caller, readonly (Node | undefined)[]>>()

  /** Starts the call of a renderer; the result ends it, with the node the renderer read or null for a failure. */
  call(extension: Node): (read: Extension | null) => void {
    const before = this.returned.length
    const outer = this.handed
    const { current } = this
    this.handed = []
    const caller: Caller = this.current = { extension: rendererOrigin(extension), call: 0 }
    return (read) => {
      const { handed } = this
      this.handed = outer
      this.current = current
      if (read === null) {
        this.returned.length = before
        this.returnedBy.length = before
        return
      }
      caller.call = this.calls++
      this.callers.push(caller)
      const written = new RenderedExtension(read, handed, caller.call)
      const earlier = this.rendered.get(standIn(extension))
      if (earlier !== undefined) this.repeated.push(earlier)
      for (const name of [extension, rendererOrigin(extension), standIn(extension)]) this.rendered.set(name, written)
    }
  }

  hand(nodes: readonly Node[]): void {
    this.handed.push({ nodes, start: this.returned.length })
    this.keep(nodes.length === 0 ? NO_NODE : nodes)
  }

  private keep(nodes: readonly (Node | null)[]): void {
    const { current } = this
    if (current === null) return
    pushAll(this.returned, nodes)
    for (let count = nodes.length; count > 0; count--) this.returnedBy.push(current)
  }

  /** The point in the output that `discard` counts from. */
  position(): RenderedPosition {
    return { returned: this.returned.length, calls: this.calls }
  }

  /** Forgets what the renderers returned between two points: the host calls them again for the same content. */
  discard(from: RenderedPosition, to: RenderedPosition): void {
    this.returned.fill(null, from.returned, to.returned)
    const isBetween = ({ call }: { call: number }): boolean => call >= from.calls && call < to.calls
    for (const [extension, written] of this.rendered) if (isBetween(written)) this.rendered.delete(extension)
    this.callers = this.callers.filter((caller) => !isBetween(caller))
    this.repeated = this.repeated.filter((written) => !isBetween(written))
  }

  /** The node of the document that `node`, which a renderer returned, stands for. */
  readonly nameOf = (node: Node): Node => {
    this.output ??= this.readOutput()
    return this.named(node)
  }

  /** Where the output holds `node`, which a renderer made. */
  readonly madeAt = (node: Node): MadePlace | undefined => {
    this.output ??= this.readOutput()
    return this.madePlaces.get(node)
  }

  private readonly named = (node: Node): Node => this.copies.get(node) ?? standIn(node)

  /** Marks `entries`, found on an element that a renderer made, with the place of that element between the returned nodes. */
  mark(entries: readonly Diagnostic[]): void {
    if (entries.length === 0) return
    for (const entry of entries) this.elements.set(entry, this.returned.length)
    this.keep(NO_NODE)
  }

  /** The place below its extension node of an entry found on an element that a renderer made. */
  readonly placeInside = (entry: Diagnostic): number | undefined => {
    const returned = this.elements.get(entry)
    return returned === undefined ? undefined : this.placeBehind(returned)
  }

  /** Where the output holds what is `left` in the list of `view` at the place `at`, or null. */
  locate(view: ExtensionView | null, left: Left, at: number): OutputPlace | null {
    const path = [at]
    const visits = left.asksForEntry === true ? this.entryVisits : this.lossVisits
    let index = view === null ? undefined : this.placeOf(left, view, visits)
    for (let around = view; around !== null; around = around.above) {
      const { extension, step, start } = around
      const written = this.writtenAs(extension)
      if (index === undefined && (written !== undefined || step !== 'fallback')) return null
      // The slots and the fallback can share a title, so only the list tells which of them a renderer above read.
      if (written === undefined && step === 'fallback' && this.readsSlot(extension, index)) return null
      if (written !== undefined && index !== undefined) path.unshift(index)
      // Without a renderer of its own, the one of a node above took the content, or the host wrote the fallback.
      if (written === undefined && index !== undefined) continue
      path.unshift(start)
      index = this.indexOf(extension, this.copyAt(around.above, start, visits))
    }
    return path
  }

  private writtenAs(extension: Node): RenderedExtension | undefined {
    this.output ??= this.readOutput()
    return this.rendered.get(extension) ?? this.rendered.get(rendererOrigin(extension))
  }

  /** The copy that the nearest extension from `view` on with a renderer returned: it returned the content of the ones without. */
  private copyAt(view: ExtensionView | null, visit: number, visits: Visits): ReturnedCopy {
    const around = this.nearestWritten(view)
    if (around === null) return { by: undefined, order: () => 0 }
    return { by: this.callerOf(around, visits), order: (item) => visits.order(around.start, item, visit) }
  }

  private nearestWritten(view: ExtensionView | null): ExtensionView | null {
    let around = view
    while (around !== null && this.writtenAs(around.extension) === undefined) around = around.above
    return around
  }

  /** The call that read the extension of `view` where the walk met it: an extension that stands twice is read twice. */
  private callerOf(view: ExtensionView, visits: Visits): Caller | undefined {
    // Without recursion: extensions can nest deeper than the call stack.
    const unknown: ExtensionView[] = []
    let around = this.nearestWritten(view)
    while (around !== null && !this.callerAt.has(around.start)) {
      unknown.push(around)
      around = this.nearestWritten(around.above)
    }
    for (const { above, extension, start } of unknown.reverse()) {
      const outer = this.nearestWritten(above)
      const isWritten = outer === null ? this.isInFallbacks(above) : this.indexOf(extension, {
        by: this.callerAt.get(outer.start), order: (item) => visits.order(outer.start, item, start),
      }) !== undefined
      this.callerAt.set(start, isWritten ? this.nextCaller(this.nameOf(extension)) : undefined)
    }
    return this.callerAt.get(view.start)
  }

  /** Whether the host writes the list of `view`: without a renderer around it, only a fallback reaches the output. */
  private isInFallbacks(view: ExtensionView | null): boolean {
    let around = view
    while (around !== null && around.step === 'fallback' && !this.inFallbacks.has(around)) around = around.above
    if (around !== null && around.step !== 'fallback') return false
    for (let known = view; known !== around && known !== null; known = known.above) this.inFallbacks.add(known)
    return true
  }

  private nextCaller(extension: Node): Caller | undefined {
    this.callersOf ??= this.readCallers()
    const call = this.metCalls.get(extension) ?? 0
    this.metCalls.set(extension, call + 1)
    return this.callersOf.get(extension)?.[call]
  }

  private readCallers(): Map<Node, Caller[]> {
    const callers = new Map<Node, Caller[]>()
    for (const caller of this.callers) {
      const name = this.nameOf(caller.extension)
      const known = callers.get(name)
      if (known === undefined) callers.set(name, [caller])
      else known.push(caller)
    }
    return callers
  }

  private placeOf({ owner, nodes, visit, dropped }: Left, view: ExtensionView, visits: Visits): number | undefined {
    const copy = this.copyAt(view, visit, visits)
    if (dropped === undefined) return this.indexIn(nodes, copy)
    const { list, at } = dropped
    if (list.length === 0) return this.placeOfEmpty(owner, list, owner === view.extension ? view.step : undefined, copy)
    if (copy.by === undefined) return undefined
    const known = this.nearest.get(list) ?? new Map<Caller, readonly (Node | undefined)[]>()
    const nearest = known.get(copy.by) ?? this.nearestIn(list, copy.by)
    this.nearest.set(list, known.set(copy.by, nearest))
    const node = nearest[at]
    return node === undefined ? undefined : this.indexOf(node, copy)
  }

  private indexIn(nodes: readonly Node[], copy: ReturnedCopy): number | undefined {
    const node = copy.by === undefined ? undefined : this.firstOf(nodes, copy.by)
    return node === undefined ? undefined : this.indexOf(node, copy)
  }

  /** The place of a list in which the profile left nothing. Where no renderer returned it, that of the node that holds it. */
  private placeOfEmpty(owner: Node, list: readonly Node[], step: string | undefined, copy: ReturnedCopy): number | undefined {
    let name = step
    if (name === undefined) forEachSlot(owner, (nodes, slot) => { if (nodes === list) name = slot })
    const place = this.returnedLists().get(owner)?.get(name ?? 'children')?.[copy.order(list)]
    return place ?? (step === undefined ? this.indexOf(owner, copy) : undefined)
  }

  /** Whether a renderer returned a slot of `extension` and nothing else that holds the content at `index`. */
  private readsSlot(extension: Extension, index: number | undefined): boolean {
    let places = this.slotPlaces.get(extension)
    if (places === undefined) this.slotPlaces.set(extension, places = this.placesOfSlots(extension))
    return places.size > 0 && (index === undefined || places.has(index))
  }

  /** The place of each slot of `extension` that a renderer returned, and those of the nodes in it. */
  private placesOfSlots(extension: Extension): Set<number> {
    const places = new Set<number>()
    const returned = this.returnedLists().get(extension)
    forEachSlot(extension, (nodes, name) => {
      const start = returned?.get(name)?.[0]
      if (start === undefined || !name.startsWith('slots/')) return
      places.add(start)
      for (const node of nodes) places.add(this.positionOf(node)?.at ?? start)
    })
    return places
  }

  private returnedLists(): ReadonlyMap<Node, ReadonlyMap<string, readonly number[]>> {
    if (this.lists !== undefined) return this.lists
    this.output ??= this.readOutput()
    const lists = new Map<Node, Map<string, readonly number[]>>()
    for (const written of new Set(this.rendered.values())) {
      written.readLists((starts, holder, name) => {
        const list = lists.get(this.named(holder)) ?? new Map<string, readonly number[]>()
        list.set(name, starts.map((start) => this.placeBehind(start)))
        lists.set(this.named(holder), list)
      })
    }
    return this.lists = lists
  }

  /** For each place in `list`, what `by` returned of the node before it, or of the one behind it. */
  private nearestIn(list: readonly Node[], by: Caller): (Node | undefined)[] {
    const own = list.map((node) => this.firstOf([node], by))
    const places: (Node | undefined)[] = [undefined]
    for (const node of own) places.push(node ?? places.at(-1))
    const first = own.find((node) => node !== undefined)
    return places.map((node) => node ?? first)
  }

  /** The first node in `nodes` or their content that `by` returned: a renderer can return the content alone. */
  private firstOf(nodes: readonly Node[], by: Caller): Node | undefined {
    for (const node of subtrees(nodes, false)) {
      const first = this.positionOf(node)
      if (first !== undefined && this.placesBy(first, by).length > 0) return node
    }
    return undefined
  }

  private positionOf(node: Node): OutputPosition | undefined {
    this.output ??= this.readOutput()
    return this.output.get(this.nameOf(node))
  }

  /** The place of `node` for one of the visits of the walk: a node that stands twice can be returned once. */
  private indexOf(node: Node, { by, order }: ReturnedCopy): number | undefined {
    const first = this.positionOf(node)
    if (first === undefined || by === undefined) return undefined
    // Another renderer can have returned the same node.
    const own = this.placesBy(first, by)
    return own.length === 0 ? undefined : own[order(this.nameOf(node))]
  }

  /** The places of a node, of which `first` is the first, that the call `by` returned. */
  private placesBy(first: OutputPosition, by: Caller): readonly number[] {
    let places = this.byRenderer.get(first)
    if (places === undefined) {
      places = new Map<Caller, number[]>()
      this.byRenderer.set(first, places)
      for (let position: OutputPosition | undefined = first; position !== undefined; position = position.next) {
        const known = places.get(position.by)
        if (known === undefined) places.set(position.by, [position.at])
        else known.push(position.at)
      }
    }
    return places.get(by) ?? []
  }

  private readOutput(): Map<Node, OutputPosition> {
    // The renderer around a copied extension ends last, and names the copy that the one of the extension read.
    const calls = [...new Set([...this.rendered.values(), ...this.repeated])].sort((a, b) => b.call - a.call)
    for (const written of calls) written.nameCopies(this.copies, this.made, this.named)
    for (const [extension, written] of [...this.rendered].reverse()) this.rendered.set(this.named(extension), written)
    const output = new Map<Node, OutputPosition>()
    const last = new Map<Node, OutputPosition>()
    this.returned.forEach((node, index) => {
      this.starts.push(this.reached)
      if (node === null) this.reached++
      else this.place(node, this.returnedBy[index]!, output, last)
    })
    return output
  }

  /** Gives `node` and its content one place, or a place for each node a renderer put in it, in any order. */
  private place(returned: Node, by: Caller, output: Map<Node, OutputPosition>, last: Map<Node, OutputPosition>): void {
    const pending = [returned]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const made = this.made.has(node)
      const at = this.reached++
      if (made) this.madePlaces.set(node, { extension: by.extension, at })
      for (const inside of made ? [node] : subtrees([node], false)) {
        const name = this.named(inside)
        const position: OutputPosition = { at, by }
        const before = last.get(name) ?? output.get(name)
        if (before === undefined) output.set(name, position)
        else {
          before.next = position
          last.set(name, position)
        }
      }
      const content: Node[] = []
      if (made && !isQualifiedExtension(node)) forEachSlot(node, (nodes) => { pushAll(content, nodes) })
      pushReversed(pending, content)
    }
  }

  /** The place behind the first `returned` nodes. */
  private placeBehind(returned: number): number {
    this.output ??= this.readOutput()
    return (this.starts[returned] ?? this.reached) - 0.5
  }
}

const NO_NODE: readonly null[] = [null]

/** A point in what the renderers returned. */
export interface RenderedPosition {
  returned: number
  calls: number
}

/** One call of the renderer of `extension`, numbered when it ends. */
interface Caller {
  extension: Node
  call: number
}

/** One place of a node in the output, the renderer call that returned it there, and the next place of the node. */
interface OutputPosition {
  at: number
  by: Caller
  next?: OutputPosition
}

/** Which of the places of a node or a list is meant: that of the call `by`, at the index `order` gives this visit. */
interface ReturnedCopy {
  by: Caller | undefined
  order: (item: object) => number
}

/** Numbers the visits of a shared object that one call of a renderer read: each takes one of the places it returned. */
class Visits {
  private readonly orders = new Map<number, Map<object, Map<number, number>>>()

  /** The number of earlier visits of `item` below the extension met at `start`. */
  order(start: number, item: object, visit: number): number {
    const below = this.orders.get(start) ?? new Map<object, Map<number, number>>()
    const visits = below.get(item) ?? new Map<number, number>()
    const known = visits.get(visit) ?? visits.size
    this.orders.set(start, below.set(item, visits.set(visit, known)))
    return known
  }
}

/** A list a renderer returned, and the index of its first node among all returned nodes. */
interface HandedList {
  nodes: readonly Node[]
  start: number
}

/** Each node of `copied` with the one at its place in `original`, which is equal. */
function pairs(copied: Node, original: Node): [Node, Node][] {
  const inside = [...subtrees([original], true)]
  return [...subtrees([copied], true)].flatMap((copy, at): [Node, Node][] => {
    const node = inside[at]
    return node === undefined ? [] : [[copy, node]]
  })
}

/** An extension node that a renderer wrote. */
class RenderedExtension {
  /** The node the renderer read. */
  private readonly read: Extension
  private readonly handed: readonly HandedList[]
  /** The number of the renderer call. */
  readonly call: number
  private named = false

  constructor(read: Extension, handed: readonly HandedList[], call: number) {
    this.read = read
    this.handed = handed
    this.call = call
  }

  /** Calls `visit` for each list the renderer read, with the starts of its returned copies, the node that holds it and its name there. */
  readLists(visit: (starts: readonly number[], holder: Node, name: string) => void): void {
    const handed = new Map<readonly Node[], number[]>()
    for (const { nodes, start } of this.handed) {
      const list = originalList(nodes)
      const starts = handed.get(list)
      if (starts === undefined) handed.set(list, [start])
      else starts.push(start)
    }
    if (handed.size === 0) return
    for (const holder of subtrees([this.read], true)) {
      forEachSlot(holder, (nodes, name) => {
        const starts = handed.get(nodes)
        if (starts !== undefined) visit(starts, holder, name)
      })
    }
  }

  /** Adds to `copies` each returned node that is a copy of one the renderer read, with that node. */
  nameCopies(copies: Map<Node, Node>, made: Set<Node>, nameOf: (node: Node) => Node): void {
    if (this.named) return
    this.named = true
    const own = [...subtrees([this.read], true)]
    const known = new Set(own.map(nameOf))
    let originals: Originals | undefined
    const lists = this.handed.map(({ nodes }) => nodes)
    for (const nodes of lists) {
      const unknown = nodes.filter((node) => !known.has(nameOf(node)))
      if (unknown.length === 0) continue
      originals ??= new Originals(this.read, own)
      const found = originals.of(unknown)
      for (const [at, copied] of unknown.entries()) {
        const original = found[at]
        if (original === undefined) {
          // The renderer changed the copy; what is in it can still be equal.
          made.add(copied)
          forEachSlot(copied, (content) => { lists.push(content) })
          continue
        }
        const added = pairs(copied, original).filter(([copy]) => !known.has(nameOf(copy)))
        for (const [copy, node] of added) copies.set(copy, nameOf(node))
      }
    }
  }
}

/** The nodes a renderer read, by their content and by the list that holds them. */
class Originals {
  /** The lists of the extension node, and last all nodes below them; each by content, the first node at the end. */
  private readonly lists: Map<number, Node[]>[] = []
  private readonly parents = new Map<Node, Node>()
  private readonly used = new Set<Node>()
  private readonly contentOf = new Contents().of

  constructor(read: Extension, own: readonly Node[]) {
    forEachSlot(read, (nodes) => { this.lists.push(byContent(nodes, this.contentOf)) })
    this.lists.push(byContent(own, this.contentOf))
    for (const node of own) forEachSlot(node, (nodes) => { for (const child of nodes) this.parents.set(standIn(child), node) })
  }

  /** The original of each of `copies`, which a renderer returned as one list: from the list that holds most of them. */
  of(copies: readonly Node[]): (Node | undefined)[] {
    const keys = copies.map(this.contentOf)
    const held = this.lists.slice(0, -1).map((list) => ({ list, count: keys.filter((key) => list.has(key)).length }))
      .sort((a, b) => b.count - a.count).map(({ list }) => list)
    return copies.map((copy, at) => {
      const key = keys[at] ?? this.contentOf(copy)
      const around = this.around(copy)
      const original = around !== undefined && this.contentOf(around) === key ? around : this.take([...held, ...this.lists.slice(-1)], key)
      if (original !== undefined) this.used.add(original)
      return original
    })
  }

  /** The node whose own content a shallow copy still holds. */
  private around(copy: Node): Node | undefined {
    let parent: Node | undefined
    forEachSlot(copy, ([child]) => { if (child !== undefined) parent ??= this.parents.get(standIn(child)) })
    return parent
  }

  private take(lists: readonly Map<number, Node[]>[], key: number): Node | undefined {
    for (const list of lists) {
      const nodes = list.get(key) ?? []
      for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) if (!this.used.has(node)) return node
    }
    return undefined
  }
}

/** Numbers values so that equal ones share a number, whatever the order of their fields. */
class Contents {
  private readonly numbers = new Map<string, number>()
  private readonly read = new Map<object, number>()

  readonly of = (root: object): number => {
    // A stack: content can nest deeper than the call stack.
    const pending = [root]
    for (let value = pending.at(-1); value !== undefined; value = pending.at(-1)) {
      const fields = Object.entries(value) as [string, unknown][]
      const unread = fields.flatMap(([, field]) => isObject(field) && !this.read.has(field) ? [field] : [])
      if (!this.read.has(value) && unread.length > 0) {
        pushAll(pending, unread)
        continue
      }
      pending.pop()
      if (!this.read.has(value)) this.read.set(value, this.number(Array.isArray(value), fields))
    }
    return this.read.get(root)!
  }

  private number(list: boolean, fields: [string, unknown][]): number {
    const known = fields.flatMap(([name, field]) => field === undefined ? [] : [[name, isObject(field) ? [this.read.get(field)] : field]])
    const key = JSON.stringify([list, list ? known : known.sort(([a], [b]) => String(a) < String(b) ? -1 : 1)])
    let number = this.numbers.get(key)
    if (number === undefined) this.numbers.set(key, number = this.numbers.size)
    return number
  }
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function byContent(nodes: readonly Node[], contentOf: (node: Node) => number): Map<number, Node[]> {
  const found = new Map<number, Node[]>()
  for (const node of [...nodes].reverse()) {
    const key = contentOf(node)
    const equal = found.get(key)
    if (equal === undefined) found.set(key, [node])
    else equal.push(node)
  }
  return found
}

/** The nodes of `list` and those inside them, on request without the content of an extension, which its own renderer selects. */
function* subtrees(list: readonly Node[], extensions: boolean): Generator<Node, undefined> {
  const pending: Node[] = [...list]
  for (const node of pending) {
    yield node
    if (extensions || !isQualifiedExtension(node)) forEachSlot(node, (nodes) => { pushAll(pending, nodes) })
  }
  return undefined
}
