// C2-X-036: which copy of an extension the renderers wrote, and where, told by the nodes they returned.
import { pushAll } from './arrays.ts'
import { type BlockExtensionNode, forEachSlot, type InlineExtensionNode, isQualifiedExtension, type Node } from './ast.ts'
import { type Diagnostic, standIn } from './diagnostics.ts'
import { type Left } from './profile-losses.ts'
import { rendererOrigin } from './resolve-extension.ts'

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
  private readonly returned: Node[] = []
  private handed: HandedList[] = []
  /** The nodes the output holds, each with the index of the returned node it stands in. */
  private output: ReadonlyMap<Node, number> | undefined
  /** The nodes a renderer copied itself, each with the node it stands for; such a copy may be frozen. */
  private readonly copies = new Map<Node, Node>()
  private readonly elements = new Map<Diagnostic, number>()
  private readonly nearest = new Map<readonly Node[], readonly (number | undefined)[]>()

  /** Starts the call of a renderer; the result ends it, with the node the renderer read or null for a failure. */
  call(extension: Node): (read: Extension | null) => void {
    const before = this.returned.length
    const outer = this.handed
    this.handed = []
    return (read) => {
      const { handed } = this
      this.handed = outer
      if (read === null) {
        this.returned.length = before
        return
      }
      const written = new RenderedExtension(read, handed)
      for (const name of [extension, rendererOrigin(extension), standIn(extension)]) this.rendered.set(name, written)
    }
  }

  hand(nodes: readonly Node[]): void {
    this.handed.push({ nodes, start: this.returned.length })
    pushAll(this.returned, nodes)
  }

  /** The node of the document that `node`, which a renderer returned, stands for. */
  readonly nameOf = (node: Node): Node => {
    this.output ??= this.readOutput()
    return this.named(node)
  }

  private readonly named = (node: Node): Node => this.copies.get(node) ?? standIn(node)

  /** Marks `entries`, found on an element that a renderer made, with the place of that element between the returned nodes. */
  mark(entries: readonly Diagnostic[]): void {
    for (const entry of entries) this.elements.set(entry, this.returned.length - 0.5)
  }

  /** The place below its extension node of an entry found on an element that a renderer made. */
  readonly placeInside = (entry: Diagnostic): number | undefined => this.elements.get(entry)

  /** Where the output holds what is `left` in the list of `view` at the place `at`, or null. */
  locate(view: ExtensionView | null, left: Left, at: number): OutputPlace | null {
    const path = [at]
    let index = view === null ? undefined : this.placeOf(left, view)
    for (let around = view; around !== null; around = around.above) {
      const { extension, step, start } = around
      const written = this.writtenAs(extension)
      if (index === undefined && (written !== undefined || step !== 'fallback')) return null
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
    // The list around an empty one tells whether it is written.
    if (list.length === 0) return owner === view.extension ? this.writtenAs(view.extension)?.placeOfEmpty(view.step) : this.indexOf(owner)
    let nearest = this.nearest.get(list)
    if (nearest === undefined) this.nearest.set(list, nearest = this.nearestIn(list))
    return nearest[at]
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
      written.nameCopies(this.copies, this.named)
      this.rendered.set(this.named(extension), written)
    }
    const output = new Map<Node, number>()
    this.returned.forEach((node, index) => {
      for (const inside of subtrees([node], false)) {
        const name = this.named(inside)
        if (!output.has(name)) output.set(name, index)
      }
    })
    return output
  }
}

/** A list a renderer returned, and the index of its first node among all returned nodes. */
interface HandedList {
  nodes: readonly Node[]
  start: number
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

  /** The place of the list at `step`, in which the profile left nothing, where the renderer returned that list. */
  placeOfEmpty(step: string): number | undefined {
    let list: readonly Node[] | undefined
    forEachSlot(this.read, (nodes, name) => { if (name === step) list = nodes })
    return this.handed.find(({ nodes }) => nodes === list)?.start
  }

  /** Adds to `copies` each returned node that is a copy of one the renderer read, with that node. */
  nameCopies(copies: Map<Node, Node>, nameOf: (node: Node) => Node): void {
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
      originals.of(unknown).forEach((original, at) => {
        if (original === undefined) {
          // The renderer changed the copy; what is in it can still be equal.
          forEachSlot(unknown[at]!, (content) => { lists.push(content) })
          return
        }
        const inside = subtrees([original], true)
        for (const copy of subtrees([unknown[at]!], true)) {
          const node = inside.next().value
          if (node !== undefined && !known.has(nameOf(copy))) copies.set(copy, nameOf(node))
        }
      })
    }
  }
}

/** The nodes a renderer read, by their content and by the list that holds them. */
class Originals {
  /** The lists of the extension node, and last all nodes below them; each by content, the first node at the end. */
  private readonly lists: Map<string, Node[]>[] = []
  private readonly parents = new Map<Node, Node>()
  private readonly used = new Set<Node>()

  constructor(read: Extension, own: readonly Node[]) {
    forEachSlot(read, (nodes) => { this.lists.push(byContent(nodes)) })
    this.lists.push(byContent(own))
    for (const node of own) forEachSlot(node, (nodes) => { for (const child of nodes) this.parents.set(standIn(child), node) })
  }

  /** The original of each of `copies`, which a renderer returned as one list: from the list that holds most of them. */
  of(copies: readonly Node[]): (Node | undefined)[] {
    const keys = copies.map(contentKey)
    const held = this.lists.slice(0, -1).map((list) => ({ list, count: keys.filter((key) => list.has(key)).length }))
      .sort((a, b) => b.count - a.count).map(({ list }) => list)
    return copies.map((copy, at) => {
      const key = keys[at]!
      const around = this.around(copy)
      const original = around !== undefined && contentKey(around) === key ? around : this.take([...held, ...this.lists.slice(-1)], key)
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

  private take(lists: readonly Map<string, Node[]>[], key: string): Node | undefined {
    for (const list of lists) {
      const nodes = list.get(key) ?? []
      for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) if (!this.used.has(node)) return node
    }
    return undefined
  }
}

function byContent(nodes: readonly Node[]): Map<string, Node[]> {
  const found = new Map<string, Node[]>()
  for (const node of [...nodes].reverse()) {
    const key = contentKey(node)
    const equal = found.get(key)
    if (equal === undefined) found.set(key, [node])
    else equal.push(node)
  }
  return found
}

/** The content of `node`, whatever the order of its fields. */
function contentKey(node: Node): string {
  return JSON.stringify(node, (_, value: object | string | number | boolean | null) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value)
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
