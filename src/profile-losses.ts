// The render losses of a profile (C2-H-129) in the order and the view in which the render writes their constructs
// (C2-H-205, C2-X-036). The filter reads the whole tree before the render, so each loss keeps the place where it was
// found, and the merge keeps the ones whose place was written.
import { pushAll } from './arrays.ts'
import { type BlockExtensionNode, captionedFence, forEachSlot, type InlineExtensionNode, type Node } from './ast.ts'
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
}

/** What an output wrote, as far as it decides which losses of a profile count. */
export interface Written {
  /** The notes whose bodies the output holds, in their order there. */
  notes: readonly Node[]
  /** Whether the list of an extension node was written. */
  list: (view: ExtensionView) => boolean
}

/** What the renderers of the extension nodes wrote, kept by the render. */
export class RenderedExtensions {
  /** Each extension node that a renderer wrote, with the node that the renderer read. */
  private readonly rendered = new Map<Node, Extension>()
  private readonly handed: Node[] = []
  /** The nodes in `handed` and inside them, read when a loss asks for them. */
  private content: ReadonlySet<Node> | undefined

  wrote(extension: Node, read: Extension): void {
    this.rendered.set(extension, read)
    this.rendered.set(rendererOrigin(extension), read)
  }

  hand(nodes: readonly Node[]): void {
    pushAll(this.handed, nodes)
  }

  /** C2-X-036: the `children` and slots that the renderer wrote, and the fallback where none did. */
  writes({ extension, step }: ExtensionView): boolean {
    const read = this.rendered.get(extension) ?? this.rendered.get(rendererOrigin(extension))
    if (read === undefined) return step === 'fallback'
    const { fallback = [], children, slots = {} } = read
    // A renderer may return the fallback, which can share its nodes with the slots.
    if (step === 'fallback') return this.holds(fallback) && ![children, ...Object.values(slots)].some((list) => this.holds(list))
    return this.holds(step === 'children' ? children : slots[step.slice('slots/'.length)] ?? [])
  }

  /** Whether the renderer returned a node of `list`, or one inside them. */
  private holds(list: readonly Node[]): boolean {
    const content = this.content ??= new Set([...subtrees(this.handed)].map(standIn))
    for (const node of subtrees(list)) if (content.has(standIn(node))) return true
    return false
  }
}

function* subtrees(list: readonly Node[]): Generator<Node> {
  const pending: Node[] = [...list]
  for (const node of pending) {
    yield node
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) })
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

  /** Gives the losses reported since the last call the place of the filter. */
  settle(): void {
    const { entries, nodes } = this.found
    const settled = this.losses.length
    entries.slice(settled).forEach((entry, at) => {
      this.losses.push({ entry, node: nodes[settled + at] ?? null, place: this.place(), view: this.view })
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
    const losses = this.losses.filter((loss) => order.writes(loss.place) && isWritten(loss.view, written.list))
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

/** C2-X-036: whether every extension above a loss was written through the list that leads to it. */
function isWritten(view: ExtensionView | null, writes: Written['list']): boolean {
  for (let at = view; at !== null; at = at.above) if (!writes(at)) return false
  return true
}
