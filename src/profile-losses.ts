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
  /** Where the filter entered the list and left it, as `Place.at`. */
  start: number
  end: number
  /** How far the list stands in the output from where the filter met it. */
  shift: number
}

/** The document, or the note whose body holds the nodes, and the list there; `at` counts the nodes the filter met. */
interface Place {
  note: Node | null
  view: ExtensionView | null
  at: number
}

interface FoundLoss {
  entry: Diagnostic
  node: Node | null
  place: Place
  /** What stands in the list for the node, or what holds the list where nothing does. */
  nodes: readonly Node[]
}

/** What an output wrote, as far as it decides which losses of a profile count. */
export interface Written {
  /** The notes whose bodies the output holds, in their order there. */
  notes: readonly Node[]
  /** Whether it holds the nodes, which stand in the list of the view. */
  holds: (view: ExtensionView | null, nodes: readonly Node[]) => boolean
  /** Where a renderer wrote a list of an extension, compared with its other lists. */
  rank?: (view: ExtensionView) => number
  /** The node whose place an entry of the output has, where that is not the node it is about. */
  about?: (entry: Diagnostic, node: Node) => Node
}

/** What the renderers of the extension nodes returned, kept by the render. */
export class RenderedExtensions {
  /** Each extension node that a renderer wrote, with the node it read and what it returned. */
  private readonly rendered = new Map<Node, { read: Extension, returned: readonly Node[] }>()
  private readonly returned: Node[] = []
  /** The nodes the output holds, each with the index of the returned node it stands in. */
  private content: Map<Node, number> | undefined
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
      // An empty list has only the extension itself to stand for it.
      if (inside[0] === extension || !this.holds(inside)) {
        if (written !== undefined || step !== 'fallback') return false
        inside = [extension]
      } else if (written !== undefined) inside = [extension]
      // Otherwise the renderer of a node above took the content of this one.
    }
    return true
  }

  /** The first place of a node of the list among what the renderers returned. */
  rank({ extension, step }: ExtensionView): number {
    const written = this.rendered.get(extension) ?? this.rendered.get(rendererOrigin(extension))
    if (written === undefined) return 0
    this.matchCopies(extension, written)
    let rank = Infinity
    forEachSlot(written.read, (list, name) => {
      if (name !== step) return
      for (const node of subtrees(list, true)) rank = Math.min(rank, this.output().get(standIn(node)) ?? Infinity)
    })
    return rank
  }

  private output(): Map<Node, number> {
    if (this.content !== undefined) return this.content
    const content = this.content = new Map<Node, number>()
    this.returned.forEach((node, at) => {
      for (const inside of subtrees([node], false)) if (!content.has(standIn(inside))) content.set(standIn(inside), at)
    })
    return content
  }

  private holds(nodes: readonly Node[]): boolean {
    const output = this.output()
    return nodes.some((node) => output.has(standIn(node)))
  }

  /** A renderer may return its own copies of the nodes it read; each one stands for the equal node. */
  private matchCopies(extension: Extension, { read, returned }: { read: Extension, returned: readonly Node[] }): void {
    if (this.matched.has(extension)) return
    this.matched.add(extension)
    const own = [...subtrees([read], true)]
    const known = new Set(own.map(standIn))
    const copies = new Map<string, number[]>()
    for (const node of returned) {
      const at = this.output().get(standIn(node))
      if (known.has(standIn(node)) || at === undefined) continue
      const key = JSON.stringify(node)
      copies.set(key, [...copies.get(key) ?? [], at])
    }
    if (copies.size === 0) return
    for (const node of own) {
      const at = copies.get(JSON.stringify(node))?.shift()
      if (at !== undefined) for (const equal of subtrees([node], false)) this.output().set(standIn(equal), at)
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
  /** The lists of each extension node, by the visits of the filter. */
  private readonly visits: ExtensionView[][] = []
  private readonly lastVisit = new Map<Extension, ExtensionView[]>()
  private note: Node | null = null
  private view: ExtensionView | null = null
  private section: number | null = null

  /** The filter reaches `node`. */
  meet(node: Node): void {
    this.met.push(node)
  }

  private place(): Place {
    return { note: this.note, view: this.view, at: this.met.length }
  }

  /** Gives the losses reported since the last call the place of the filter and the nodes they left. */
  settle(left: readonly Node[]): void {
    const { entries, nodes } = this.found
    const settled = this.losses.length
    entries.slice(settled).forEach((entry, at) => {
      this.losses.push({ entry, node: nodes[settled + at] ?? null, place: this.place(), nodes: left })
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
    const start = this.met.length
    const view: ExtensionView = { above, extension, step, start, end: start, shift: 0 }
    const visit = this.lastVisit.get(extension)
    if (visit?.at(-1)?.end === start && visit[0]?.above === above) visit.push(view)
    else {
      this.visits.push([view])
      this.lastVisit.set(extension, this.visits.at(-1) ?? [])
    }
    this.view = view
    this.turns.push(this.place())
    return () => {
      view.end = this.met.length
      this.view = above
      this.turns.push(this.place())
    }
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
    const losses = this.losses.filter((loss) => order.writes(loss.place) && written.holds(loss.place.view, loss.nodes))
    if (losses.length === 0) return rendered
    if (written.rank !== undefined) this.follow(written.rank)
    if (this.turns.length > 0) losses.sort((a, b) => order.compare(a.place, b.place))
    const merged: Findings = { entries: rendered.entries.slice(0, from), nodes: rendered.nodes.slice(0, from) }
    if (rendered.steps !== undefined || this.found.steps !== undefined) {
      merged.steps = new Map([...rendered.steps ?? [], ...this.found.steps ?? []])
    }
    const about = rendered.nodes.map((node, at) => {
      const entry = rendered.entries[at]
      return node === null || entry === undefined ? node : written.about?.(entry, node) ?? node
    })
    const placeOf = this.places(about.slice(from))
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
      const placed = about[from + at] ?? null
      const place = placed === null ? undefined : placeOf(placed)
      if (place !== undefined) add(place)
      merged.entries.push(entry)
      merged.nodes.push(node)
    })
    add(undefined)
    return merged
  }

  /** Moves the lists of each extension node to the order in which its renderer wrote them. */
  private follow(rank: (view: ExtensionView) => number): void {
    for (const visit of this.visits) {
      let start = visit[0]?.start ?? 0
      const ranked = visit.length < 2 ? [] : visit.map((view) => ({ view, rank: rank(view) }))
      // Two lists that were not written have the same infinite rank and keep their order.
      ranked.sort((a, b) => a.rank === b.rank ? 0 : a.rank - b.rank)
      for (const { view } of ranked) {
        view.shift = start - view.start
        start += view.end - view.start
      }
    }
  }

  /** The places where the filter first met `nodes`. */
  private places(nodes: Findings['nodes']): (node: Node) => Place | undefined {
    const places = new Map<Node, Place | undefined>()
    for (const node of nodes) {
      if (node === null) continue
      places.set(node, undefined).set(rendererOrigin(node), undefined).set(standIn(node), undefined)
    }
    let turn = 0
    let inside: Omit<Place, 'at'> = { note: null, view: null }
    if (places.size > 0) this.met.forEach((node, at) => {
      for (let next = this.turns[turn]; next !== undefined && next.at <= at; next = this.turns[++turn]) inside = next
      if (places.has(node) && places.get(node) === undefined) places.set(node, { note: inside.note, view: inside.view, at: at + 1 })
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
    if (a.note === b.note) return position(a) - position(b)
    if (a.note === null) return a.at <= this.section ? -1 : 1
    if (b.note === null) return b.at <= this.section ? 1 : -1
    return (this.ranks.get(a.note) ?? 0) - (this.ranks.get(b.note) ?? 0)
  }
}

/** Where the output holds the place, with the lists around it moved. */
function position({ at, view }: Place): number {
  let position = at
  for (let around = view; around !== null; around = around.above) position += around.shift
  return position
}
