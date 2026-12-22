// The render losses of a profile (C2-H-129) in the order and the view in which the render writes their constructs
// (C2-H-205, C2-X-036). The filter reads the whole tree before the render, so each loss keeps the place where it was
// found, and the merge keeps the ones whose place was written.
import { pushAll } from './arrays.ts'
import { type BlockExtensionNode, captionedFence, forEachSlot, type InlineExtensionNode, isQualifiedExtension, type Node } from './ast.ts'
import { type Diagnostic, type Findings, standIn } from './diagnostics.ts'
import { rendererOrigin } from './resolve-extension.ts'

type Extension = BlockExtensionNode | InlineExtensionNode

/** One list of an extension node on the way down to a loss. */
export interface ExtensionView {
  above: ExtensionView | null
  extension: Extension
  /** `children`, `fallback` or `slots/` and a name. */
  step: string
}

/** The document, or the note whose body holds the nodes; `at` counts the nodes the filter met, in render order. */
interface Place {
  note: Node | null
  at: number
}

interface FoundLoss {
  entry: Diagnostic
  node: Node | null
  place: Place
  view: ExtensionView | null
  /** What stands in the list of the view for the node; none where it writes nothing. */
  nodes: readonly Node[]
}

/** What an output wrote, as far as it decides which losses of a profile count. */
export interface Written {
  /** The notes whose bodies the output holds, in their order there. */
  notes: readonly Node[]
  /** Whether it holds the nodes, which stand in the list of the view. */
  holds: (view: ExtensionView | null, nodes: readonly Node[]) => boolean
}

/** What the renderers of the extension nodes returned, kept by the render. */
export class RenderedExtensions {
  /** Each extension node that a renderer wrote, with the node it read and what it returned. */
  private readonly rendered = new Map<Node, { read: Extension, returned: readonly Node[] }>()
  private readonly returned: Node[] = []
  private content: Set<Node> | undefined
  private readonly matched = new Set<Extension>()

  /** Starts the call of a renderer; the result ends it, with the node the renderer read or null for a failure. */
  call(extension: Node): (read: Extension | null) => void {
    const before = this.returned.length
    return (read) => {
      if (read === null) {
        this.returned.length = before
        return
      }
      const written = { read, returned: this.returned.slice(before) }
      this.rendered.set(extension, written).set(rendererOrigin(extension), written)
    }
  }

  hand(nodes: readonly Node[]): void {
    pushAll(this.returned, nodes)
  }

  /** C2-X-036: whether the output holds `nodes`, which stand in the list of `view`. */
  writes(view: ExtensionView | null, nodes: readonly Node[]): boolean {
    let inside = nodes
    for (let at = view; at !== null; at = at.above) {
      const { extension, step } = at
      const written = this.rendered.get(extension) ?? this.rendered.get(rendererOrigin(extension))
      if (written !== undefined) this.matchCopies(extension, written)
      if (!this.holds(inside)) {
        if (written !== undefined || step !== 'fallback') return false
        inside = [extension]
      } else if (written !== undefined) inside = [extension]
      // Otherwise the renderer of a node above took the content of this one.
    }
    return true
  }

  private holds(nodes: readonly Node[]): boolean {
    const content = this.content ??= new Set([...subtrees(this.returned, false)].map(standIn))
    return nodes.length === 0 || nodes.some((node) => content.has(standIn(node)))
  }

  /** A renderer may return its own copies of the nodes it read; each one stands for the equal node. */
  private matchCopies(extension: Extension, { read, returned }: { read: Extension, returned: readonly Node[] }): void {
    if (this.matched.has(extension)) return
    this.matched.add(extension)
    const own = [...subtrees([read], true)]
    const known = new Set(own.map(standIn))
    const copies = new Set(returned.filter((node) => !known.has(standIn(node))).map((node) => JSON.stringify(node)))
    if (copies.size === 0) return
    this.holds(own)
    for (const node of own) {
      if (!copies.delete(JSON.stringify(node))) continue
      for (const equal of subtrees([node], false)) this.content?.add(standIn(equal))
    }
  }
}

/** The nodes of `list` and those inside them, on request without the content of an extension, which its own renderer selects. */
function* subtrees(list: readonly Node[], extensions: boolean): Generator<Node> {
  const pending: Node[] = [...list]
  for (const node of pending) {
    yield node
    if (extensions || !isQualifiedExtension(node)) forEachSlot(node, (nodes) => { pushAll(pending, nodes) })
  }
}

export class ProfileLosses {
  /** The filter and the budget of derived text report here. */
  readonly found: Findings = { entries: [], nodes: [] }
  private readonly losses: FoundLoss[] = []
  /** The nodes in the order the filter met them. */
  private readonly met: Node[] = []
  /** Where in `met` the filter entered a note or left it. */
  private readonly turns: Place[] = []
  private note: Node | null = null
  private view: ExtensionView | null = null
  private section: number | null = null

  /** The filter reaches `node`. */
  meet(node: Node): void {
    this.met.push(node)
  }

  private place(): Place {
    return { note: this.note, at: this.met.length }
  }

  /** Gives the losses reported since the last call the place of the filter and the nodes they left. */
  settle(left: readonly Node[]): void {
    const { entries, nodes } = this.found
    const settled = this.losses.length
    entries.slice(settled).forEach((entry, at) => {
      this.losses.push({ entry, node: nodes[settled + at] ?? null, place: this.place(), view: this.view, nodes: left })
    })
  }

  /** C2-H-093: the notes stand behind the content of the first directive that places them. */
  placeNotes(): void {
    this.section ??= this.met.length
  }

  /** Enters the body of `note`. The returned function leaves it. */
  enterNote(note: Node): () => void {
    const { note: outer, view } = this
    this.note = note
    this.view = null
    this.turns.push(this.place())
    return () => {
      this.note = outer
      this.view = view
      this.turns.push(this.place())
    }
  }

  /** Enters the list of `extension` at `step`. The returned function leaves it. */
  enterSlot(extension: Extension, step: string): () => void {
    const above = this.view
    this.view = { above, extension, step }
    return () => { this.view = above }
  }

  /** C2-X-082: the host writes the caption of a claimed code block in both views. */
  enterCaption(code: Node): () => void {
    const view = this.view
    if (view?.step === 'fallback' && captionedFence(view.extension) === code) this.view = view.above
    return () => { this.view = view }
  }

  /**
   * Puts the losses of the profile among the entries of `rendered` behind the first `from`, which keep their order:
   * each stands before the first entry whose construct the render reaches later.
   */
  merge(rendered: Findings, from: number, written: Written): Findings {
    const order = new RenderOrder(written.notes, this.section)
    const losses = this.losses.filter((loss) => order.writes(loss.place) && written.holds(loss.view, loss.nodes))
    if (this.turns.length > 0) losses.sort((a, b) => order.compare(a.place, b.place))
    if (losses.length === 0) return rendered
    const merged: Findings = { entries: rendered.entries.slice(0, from), nodes: rendered.nodes.slice(0, from) }
    if (rendered.steps !== undefined || this.found.steps !== undefined) {
      merged.steps = new Map([...rendered.steps ?? [], ...this.found.steps ?? []])
    }
    const placeOf = this.places(rendered.nodes.slice(from))
    let next = 0
    const add = (until: Place | undefined): void => {
      for (let loss = losses[next]; loss !== undefined; loss = losses[++next]) {
        if (until !== undefined && order.compare(loss.place, until) >= 0) return
        merged.entries.push(loss.entry)
        merged.nodes.push(loss.node)
      }
    }
    rendered.entries.slice(from).forEach((entry, at) => {
      const node = rendered.nodes[from + at] ?? null
      const place = node === null ? undefined : placeOf(node)
      if (place !== undefined) add(place)
      merged.entries.push(entry)
      merged.nodes.push(node)
    })
    add(undefined)
    return merged
  }

  /** The places where the filter first met `nodes`. */
  private places(nodes: Findings['nodes']): (node: Node) => Place | undefined {
    const places = new Map<Node, Place | undefined>()
    for (const node of nodes) {
      if (node === null) continue
      places.set(node, undefined).set(rendererOrigin(node), undefined).set(standIn(node), undefined)
    }
    let turn = 0
    let note: Node | null = null
    if (places.size > 0) this.met.forEach((node, at) => {
      for (let next = this.turns[turn]; next !== undefined && next.at <= at; next = this.turns[++turn]) note = next.note
      if (places.has(node) && places.get(node) === undefined) places.set(node, { note, at: at + 1 })
    })
    return (node) => places.get(node) ?? places.get(rendererOrigin(node)) ?? places.get(standIn(node))
  }
}

/** Compares places by the output: the document, with the bodies of its notes where the notes stand. */
class RenderOrder {
  private readonly ranks = new Map<Node, number>()
  private readonly section: number

  constructor(notes: readonly Node[], section: number | null) {
    this.section = section ?? Infinity
    notes.forEach((note, at) => { this.ranks.set(note, at) })
  }

  /** C2-H-092: a note without a reference is not written. */
  writes({ note }: Place): boolean {
    return note === null || this.ranks.has(note)
  }

  compare(a: Place, b: Place): number {
    if (a.note === b.note) return a.at - b.at
    if (a.note === null) return a.at <= this.section ? -1 : 1
    if (b.note === null) return b.at <= this.section ? 1 : -1
    return (this.ranks.get(a.note) ?? 0) - (this.ranks.get(b.note) ?? 0)
  }
}
