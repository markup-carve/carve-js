// The render losses of a profile (C2-H-129) in the order and the view in which the render writes their constructs
// (C2-H-205, C2-X-036). The filter reads the whole tree before the render, so each loss keeps the place where it was
// found, and the merge keeps the ones whose place was written.
import { captionedFence, type Node } from './ast.ts'
import { type Diagnostic, type Findings, standIn } from './diagnostics.ts'
import type { Extension, ExtensionView, OutputPlace } from './rendered-extensions.ts'
import { rendererOrigin } from './resolve-extension.ts'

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
  left: Left
}

/** What stands in a list for a node the profile took out, and the node that holds the list. */
export interface Left {
  owner: Node
  nodes: readonly Node[]
  /** Where nothing stands for the node: its list, and how many nodes the profile kept before it. */
  dropped?: { list: readonly Node[], at: number }
}

/** The extension node whose renderer made a node, and the place among what that renderer returned. */
export interface MadePlace {
  extension: Node
  at: number
}

/** What an output wrote, as far as it decides which losses of a profile count and where. */
export interface Written {
  /** The notes whose bodies the output holds, in their order there. */
  notes: readonly Node[]
  /** Where the output holds what is left in the list of a view, met at `at`, or null where it does not. */
  locate: (view: ExtensionView | null, left: Left, at: number) => OutputPlace | null
  /** The node of the document that a node the output holds stands for. */
  nameOf?: (node: Node) => Node
  /** The node of the document that a node the output made for itself is made from. */
  sourceOf?: (node: Node) => Node | undefined
  /** The place of an entry among what a renderer returned for the extension node the entry is about. */
  placeInside?: (entry: Diagnostic) => number | undefined
  /** Where a renderer put a node it made, or undefined. */
  madeAt?: (node: Node) => MadePlace | undefined
  /** The content of the caption that an entry of the output is about; the entry stands before all of it. */
  captionOf?: (entry: Diagnostic, node: Node) => readonly Node[] | undefined
}

export class ProfileLosses {
  /** The filter and the budget of derived text report here. */
  readonly found: Findings = { entries: [], nodes: [] }
  private readonly losses: FoundLoss[] = []
  /** The nodes in the order the filter met them. */
  private readonly met: Node[] = []
  /** Where in `met` the filter entered a note or a list of an extension, or left it. */
  private readonly turns: Place[] = []
  private note: Node | null = null
  private view: ExtensionView | null = null
  private section: number | null = null

  /** How many nodes the filter met. */
  get reached(): number {
    return this.met.length
  }

  /** The filter reaches `node`. */
  meet(node: Node): void {
    this.met.push(node)
  }

  private place(): Place {
    return { note: this.note, view: this.view, at: this.met.length }
  }

  /** Gives the losses reported since the last call the place of the filter and what they left. */
  settle(left: Left): void {
    const { entries, nodes } = this.found
    const settled = this.losses.length
    entries.slice(settled).forEach((entry, at) => {
      this.losses.push({ entry, node: nodes[settled + at] ?? null, place: this.place(), left })
    })
  }

  /** C2-H-093: the notes stand behind the content of the first directive that places them. */
  placeNotes(): void {
    this.section ??= this.met.length
  }

  /** Enters the body of `note`. The returned function leaves it. */
  enterNote(note: Node): () => void {
    return this.enter(note, null)
  }

  /** Enters the list at `step` of `extension`, met at `start`. The returned function leaves it. */
  enterSlot(extension: Extension, step: string, start: number, repeats: boolean): () => void {
    return this.enter(this.note, { above: this.view, extension, step, start, repeats })
  }

  /** C2-X-082: the host writes the caption of a claimed code block in both views. */
  enterCaption(code: Node): () => void {
    const { view } = this
    const claimed = view?.step === 'fallback' && captionedFence(view.extension) === code
    return this.enter(this.note, claimed ? view.above : view)
  }

  /** Enters a title, which an export can write as a caption. */
  enterTitle(): () => void {
    return this.enter(this.note, this.view)
  }

  private enter(note: Node | null, view: ExtensionView | null): () => void {
    const outer = { note: this.note, view: this.view }
    const turn = (inside: Omit<Place, 'at'>): void => {
      this.note = inside.note
      this.view = inside.view
      this.turns.push(this.place())
    }
    turn({ note, view })
    return () => { turn(outer) }
  }

  /**
   * Puts the losses of the profile among the entries of `rendered` behind the first `from`, which keep their order:
   * each stands before the first entry whose construct the render reaches later.
   */
  merge(rendered: Findings, from: number, written: Written): Findings {
    if (this.losses.length === 0) return rendered
    const order = new RenderOrder(written, this.section)
    const placed = new Map<string, Map<Node | null, ExtensionView | null>>()
    const losses = this.losses.flatMap(({ entry, node, place, left }) => {
      // The first visit of a shared list may have placed this loss; a node can also stand twice in one visit.
      const same = placed.get(entry.code) ?? new Map<Node | null, ExtensionView | null>()
      const repeated = isRepeated(place.view, same.get(node) ?? null)
      const at = repeated ? null : order.locate(place, left)
      if (at === null) return []
      placed.set(entry.code, same.set(node, place.view))
      return [{ entry, node, at }]
    })
    if (losses.length === 0) return rendered
    if (this.turns.length > 0) losses.sort((a, b) => order.compare(a.at, b.at))
    const merged: Findings = { entries: rendered.entries.slice(0, from), nodes: rendered.nodes.slice(0, from) }
    if (rendered.steps !== undefined || this.found.steps !== undefined) {
      merged.steps = new Map([...rendered.steps ?? [], ...this.found.steps ?? []])
    }
    const { nameOf = standIn } = written
    const places = this.places(rendered, from, written, order)
    let next = 0
    const add = (until?: Located): void => {
      for (let loss = losses[next]; loss !== undefined; loss = losses[++next]) {
        if (until !== undefined && order.compare(loss.at, until) >= 0) return
        merged.entries.push(loss.entry)
        merged.nodes.push(loss.node)
      }
    }
    rendered.entries.slice(from).forEach((entry, at) => {
      const place = places[at]
      if (place !== undefined) add(place)
      merged.entries.push(entry)
      const node = rendered.nodes[from + at] ?? null
      merged.nodes.push(node === null ? null : nameOf(node))
    })
    add()
    return withOneBudgetReport(merged, from)
  }

  /** The place of each entry of the output behind the first `from`, where the filter met its node. */
  private places(rendered: Findings, from: number, written: Written, order: RenderOrder): (Located | undefined)[] {
    const { nameOf = standIn, sourceOf, captionOf, placeInside, madeAt } = written
    const wanted = rendered.entries.slice(from).map((entry, at) => {
      const node = rendered.nodes[from + at] ?? null
      const caption = node === null ? undefined : captionOf?.(entry, node)
      const names = caption ?? (node === null ? [] : [sourceOf?.(node) ?? node, rendererOrigin(node), nameOf(node)])
      return { names, opens: caption !== undefined, inside: placeInside?.(entry), made: node === null ? undefined : madeAt?.(node) }
    })
    const places = new Map<Node, Located | undefined>()
    const openings = new Map<Node, Located | undefined>()
    for (const { names, opens, made } of wanted) {
      for (const name of names) (opens ? openings : places).set(name, undefined)
      if (made !== undefined) places.set(made.extension, undefined)
    }
    if (places.size + openings.size === 0) return []
    let turn = 0
    let inside: Place = { note: null, view: null, at: 0 }
    const find = (found: Map<Node, Located | undefined>, node: Node, at: number): void => {
      if (!found.has(node) || found.get(node) !== undefined) return
      const { note, view } = inside
      found.set(node, order.locate({ note, view, at }, { owner: node, nodes: [node] }) ?? { note, path: [at] })
    }
    this.met.forEach((node, at) => {
      for (let next = this.turns[turn]; next !== undefined && next.at <= at; next = this.turns[++turn]) inside = next
      find(places, node, at + 1)
      // Behind what stands before the caption, and before the first node in it.
      find(openings, node, inside.at + 0.5)
    })
    const placed = (place: Located | undefined, at: number | undefined): Located | undefined =>
      place === undefined || at === undefined ? place : { ...place, path: [...place.path, at] }
    return wanted.map(({ names, opens, inside: at, made }) => {
      const place = names.map((name) => (opens ? openings : places).get(name)).find((found) => found !== undefined)
      return place === undefined && made !== undefined ? placed(places.get(made.extension), made.at) : placed(place, at)
    })
  }
}

/** C2-H-201: only the first construct that overran the budget of derived text is reported. */
function withOneBudgetReport(findings: Findings, from: number): Findings {
  const isReport = ({ code }: Diagnostic): boolean => code === 'derived-text-budget'
  const first = findings.entries.findIndex((entry, at) => at >= from && isReport(entry))
  if (first < 0) return findings
  const kept = findings.entries.map((entry, at) => at <= first || !isReport(entry))
  return { ...findings, entries: findings.entries.filter((_, at) => kept[at]), nodes: findings.nodes.filter((_, at) => kept[at]) }
}

/** Whether `view` reads a list again that `earlier` read as another slot of the same extension. */
function isRepeated(view: ExtensionView | null, earlier: ExtensionView | null): boolean {
  for (let again = view; again !== null; again = again.above) {
    if (!again.repeats) continue
    for (let first = earlier; first !== null; first = first.above) {
      if (first !== again && first.extension === again.extension && first.start === again.start) return true
    }
  }
  return false
}

interface Located {
  note: Node | null
  path: OutputPlace
}

/** Compares places by the output: the document, with the bodies of its notes where the notes stand. */
class RenderOrder {
  private readonly ranks = new Map<Node, number>()
  private readonly written: Written
  private readonly section: number

  constructor(written: Written, section: number | null) {
    this.written = written
    this.section = section ?? Infinity
    written.notes.forEach((note, at) => { this.ranks.set(note, at) })
  }

  /** The place in the output, or null where it does not hold what is left there. */
  locate({ note, view, at }: Place, left: Left): Located | null {
    // C2-H-092: a note without a reference is not written.
    if (note !== null && !this.ranks.has(note)) return null
    const path = this.written.locate(view, left, at)
    return path === null ? null : { note, path }
  }

  compare(a: Located, b: Located): number {
    if (a.note === b.note) return comparePaths(a.path, b.path)
    if (a.note === null) return (a.path[0] ?? 0) <= this.section ? -1 : 1
    if (b.note === null) return (b.path[0] ?? 0) <= this.section ? 1 : -1
    return (this.ranks.get(a.note) ?? 0) - (this.ranks.get(b.note) ?? 0)
  }
}

function comparePaths(a: OutputPlace, b: OutputPlace): number {
  for (const [at, step] of a.entries()) {
    const other = b[at]
    if (other === undefined) return 1
    if (step !== other) return step - other
  }
  return a.length - b.length
}
