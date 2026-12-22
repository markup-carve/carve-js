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
  /** Whether an earlier slot of the extension holds the same list. */
  repeats: boolean
}

/** The place of a node in an output: its place in the walk, behind that of each returned node around it. */
export type OutputPlace = readonly number[]

/** What the renderers of the extension nodes returned, kept by the render. */
export class RenderedExtensions {
  private readonly rendered = new Map<Node, RenderedExtension>()
  private readonly returned: Node[] = []
  /** The extension node whose renderer returned each of them. */
  private readonly returnedBy: Node[] = []
  private current: Node | null = null
  private handed: HandedList[] = []
  /** The nodes the output holds, each with its place there. */
  private output: ReadonlyMap<Node, number> | undefined
  /** The nodes a renderer copied itself, each with the node it stands for; such a copy may be frozen. */
  private readonly copies = new Map<Node, Node>()
  /** The returned nodes that a renderer made or changed. */
  private readonly made = new Set<Node>()
  private readonly madePlaces = new Map<Node, MadePlace>()
  /** The place of each returned node, and the first place behind them. */
  private readonly starts: number[] = []
  private reached = 0
  /** The place of each list a renderer returned, by the node that holds it and the name of the list there. */
  private lists: ReadonlyMap<Node, ReadonlyMap<string, number>> | undefined
  /** How many nodes were returned before each element a renderer made. */
  private readonly elements = new Map<Diagnostic, number>()
  private readonly slotPlaces = new Map<Extension, Set<number>>()
  private readonly nearest = new Map<readonly Node[], readonly (number | undefined)[]>()

  /** Starts the call of a renderer; the result ends it, with the node the renderer read or null for a failure. */
  call(extension: Node): (read: Extension | null) => void {
    const before = this.returned.length
    const outer = this.handed
    const { current } = this
    this.handed = []
    this.current = rendererOrigin(extension)
    return (read) => {
      const { handed } = this
      this.handed = outer
      this.current = current
      if (read === null) {
        this.returned.length = before
        this.returnedBy.length = before
        return
      }
      const written = new RenderedExtension(read, handed)
      for (const name of [extension, rendererOrigin(extension), standIn(extension)]) this.rendered.set(name, written)
    }
  }

  hand(nodes: readonly Node[]): void {
    this.handed.push({ nodes, start: this.returned.length })
    pushAll(this.returned, nodes)
    if (this.current !== null) for (let count = nodes.length; count > 0; count--) this.returnedBy.push(this.current)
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
    for (const entry of entries) this.elements.set(entry, this.returned.length)
  }

  /** The place below its extension node of an entry found on an element that a renderer made. */
  readonly placeInside = (entry: Diagnostic): number | undefined => {
    const returned = this.elements.get(entry)
    return returned === undefined ? undefined : this.placeBehind(returned)
  }

  /** Where the output holds what is `left` in the list of `view` at the place `at`, or null. */
  locate(view: ExtensionView | null, left: Left, at: number): OutputPlace | null {
    const path = [at]
    let index = view === null ? undefined : this.placeOf(left, view)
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
      index = this.indexOf(extension)
    }
    return path
  }

  private writtenAs(extension: Extension): RenderedExtension | undefined {
    this.output ??= this.readOutput()
    return this.rendered.get(extension) ?? this.rendered.get(rendererOrigin(extension))
  }

  private placeOf({ owner, nodes, dropped }: Left, view: ExtensionView): number | undefined {
    if (dropped === undefined) return this.firstOf(nodes)
    const { list, at } = dropped
    if (list.length === 0) return this.placeOfEmpty(owner, list, owner === view.extension ? view.step : undefined)
    let nearest = this.nearest.get(list)
    if (nearest === undefined) this.nearest.set(list, nearest = this.nearestIn(list))
    return nearest[at]
  }

  /** The place of a list in which the profile left nothing. Where no renderer returned it, that of the node that holds it. */
  private placeOfEmpty(owner: Node, list: readonly Node[], step: string | undefined): number | undefined {
    let name = step
    if (name === undefined) forEachSlot(owner, (nodes, slot) => { if (nodes === list) name = slot })
    const place = this.returnedLists().get(owner)?.get(name ?? 'children')
    return place ?? (step === undefined ? this.indexOf(owner) : undefined)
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
      const start = returned?.get(name)
      if (start === undefined || !name.startsWith('slots/')) return
      places.add(start)
      for (const node of nodes) places.add(this.indexOf(node) ?? start)
    })
    return places
  }

  private returnedLists(): ReadonlyMap<Node, ReadonlyMap<string, number>> {
    if (this.lists !== undefined) return this.lists
    this.output ??= this.readOutput()
    const lists = new Map<Node, Map<string, number>>()
    for (const written of new Set(this.rendered.values())) {
      written.readLists((nodes, holder, name) => {
        const list = lists.get(this.named(holder)) ?? new Map<string, number>()
        list.set(name, this.placeBehind(nodes.start))
        lists.set(this.named(holder), list)
      })
    }
    return this.lists = lists
  }

  /** For each place in `list`, the index of the node before it that the output holds, or of the one behind it. */
  private nearestIn(list: readonly Node[]): (number | undefined)[] {
    const own = list.map((node) => this.firstOf([node]))
    const places: (number | undefined)[] = [undefined]
    for (const index of own) places.push(index ?? places.at(-1))
    const first = own.find((index) => index !== undefined)
    return places.map((index) => index ?? first)
  }

  /** The index of the first node in `nodes` or their content that the output holds: a renderer can return the content alone. */
  private firstOf(nodes: readonly Node[]): number | undefined {
    for (const node of subtrees(nodes, false)) {
      const index = this.indexOf(node)
      if (index !== undefined) return index
    }
    return undefined
  }

  private indexOf(node: Node): number | undefined {
    this.output ??= this.readOutput()
    return this.output.get(this.nameOf(node))
  }

  private readOutput(): Map<Node, number> {
    // The renderer around a copied extension ends last, and names the copy that the one of the extension read.
    for (const [extension, written] of [...this.rendered].reverse()) {
      written.nameCopies(this.copies, this.made, this.named)
      this.rendered.set(this.named(extension), written)
    }
    const output = new Map<Node, number>()
    this.returned.forEach((node, index) => {
      this.starts.push(this.reached)
      this.place(node, this.returnedBy[index]!, output)
    })
    return output
  }

  /** Gives `node` and its content one place, or a place for each node a renderer put in it, in any order. */
  private place(returned: Node, extension: Node, output: Map<Node, number>): void {
    const pending = [returned]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const made = this.made.has(node)
      const at = this.reached++
      if (made) this.madePlaces.set(node, { extension, at })
      for (const inside of made ? [node] : subtrees([node], false)) {
        const name = this.named(inside)
        if (!output.has(name)) output.set(name, at)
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
  private named = false

  constructor(read: Extension, handed: readonly HandedList[]) {
    this.read = read
    this.handed = handed
  }

  /** Calls `visit` for each list the renderer read and returned, with the node that holds it and its name there. */
  readLists(visit: (list: HandedList, holder: Node, name: string) => void): void {
    const handed = new Map(this.handed.map((list) => [originalList(list.nodes), list]))
    if (handed.size === 0) return
    for (const holder of subtrees([this.read], true)) {
      forEachSlot(holder, (nodes, name) => {
        const list = handed.get(nodes)
        if (list !== undefined) visit(list, holder, name)
      })
    }
  }

  /** The nodes of `own` that the renderer returned themselves, with those inside them. */
  private directlyReturned(own: readonly Node[], known: ReadonlySet<Node>, nameOf: (node: Node) => Node): Set<Node> {
    const returned = this.handed.flatMap(({ nodes }) => nodes.filter((node) => known.has(nameOf(node))))
    const names = new Set([...subtrees(returned, true)].map(nameOf))
    return new Set(own.filter((node) => names.has(nameOf(node))))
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
      originals ??= new Originals(this.read, own, this.directlyReturned(own, known, nameOf))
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
  /** The nodes the renderer also returned themselves: a copy stands for one of them only where no other is left. */
  private readonly returned: ReadonlySet<Node>
  private readonly contentOf = new Contents().of

  constructor(read: Extension, own: readonly Node[], returned: ReadonlySet<Node>) {
    this.returned = returned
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
      const key = keys[at]!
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
    let returned: Node | undefined
    for (const list of lists) {
      const nodes = list.get(key) ?? []
      for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
        if (this.used.has(node)) continue
        if (!this.returned.has(node)) return node
        returned ??= node
      }
    }
    return returned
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
