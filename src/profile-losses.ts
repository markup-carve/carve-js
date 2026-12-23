// The render losses of a profile (C2-H-129) in the order and the view in which the render writes their constructs
// (C2-H-205, C2-X-036). The filter reads the whole tree before the render, so each loss keeps the place where it was
// found, and the merge keeps the ones whose place was written.
import { captionedFence, type Node } from './ast.ts'
import { type Diagnostic, type Findings, standIn } from './diagnostics.ts'
import type { Extension, ExtensionView, OutputPlace } from './rendered-extensions.ts'
import { rendererOrigin } from './resolve-extension.ts'

/** The document, or the note whose body holds the nodes, and the list there; `at` counts the nodes the filter met. */
export interface Place {
  note: Node | null
  view: ExtensionView | null
  at: number
  /** The block that the output writes the nodes behind, and its place, where the nodes are not written in the list itself. */
  behind: { place: Place, block: Left } | null
  /** Whether no list there reaches the output. */
  isUnwritten?: boolean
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
  /** The place of the walk where it met them, which tells its visits of a shared node apart. */
  visit: number
  /** Whether an entry of the output asks, not a loss of the profile. */
  asksForEntry?: true
  /** Where nothing stands for the node: its list, and how many nodes the profile kept before it. */
  dropped?: { list: readonly Node[], at: number }
}

/** The extension node whose renderer made a node, and the place among what that renderer returned. */
export interface MadePlace {
  extension: Node
  at: number
}

/** A title that an output writes before or behind the other content of its node, as `isLast` tells after the render. */
interface MovableTitle {
  /** Where the walk entered the node, turned from the title to the content or back, and left it. */
  from: number
  turn: number
  to: number
  /** Whether the walk met the title behind the content. */
  metLast: boolean
  isLast: () => boolean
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
  private behind: Place['behind'] = null
  private isUnwritten = false
  private section: number | null = null
  private readonly titles: MovableTitle[] = []

  /** How many nodes the filter met. */
  get reached(): number {
    return this.met.length
  }

  /** The filter reaches `node`. */
  meet(node: Node): void {
    this.met.push(node)
  }

  /** The list of the extension the filter is in. */
  get around(): ExtensionView | null {
    return this.view
  }

  /** The filter enters a node whose title can stand at either end. The returned functions tell the turn and the end. */
  watchTitle(isLast: () => boolean): { turn: () => void, leave: () => void } {
    const from = this.met.length
    const metLast = isLast()
    let turn = from
    return {
      turn: () => { turn = this.met.length },
      leave: () => { this.titles.push({ from, turn, to: this.met.length, metLast, isLast }) },
    }
  }

  place(): Place {
    return { note: this.note, view: this.view, at: this.met.length, behind: this.behind, isUnwritten: this.isUnwritten }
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
    return this.enter(note, null, null)
  }

  /** Enters the list at `step` of `extension`, met at `start`. The returned function leaves it. */
  enterSlot(extension: Extension, step: string, start: number): () => void {
    return this.enter(this.note, { above: this.view, extension, step, start })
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

  /** Enters the long description of an image in the list of `view`, which stands `behind` a block. */
  enterDescription(view: ExtensionView | null, behind: Place['behind']): () => void {
    return this.enter(this.note, view, behind)
  }

  /** Enters a list that the output leaves out, as an export does with a long description. */
  enterUnwritten(): () => void {
    return this.enter(this.note, this.view, this.behind, true)
  }

  private enter(note: Node | null, view: ExtensionView | null, behind = this.behind, isUnwritten = this.isUnwritten): () => void {
    const outer = { note: this.note, view: this.view, behind: this.behind, isUnwritten: this.isUnwritten }
    const turn = (inside: Omit<Place, 'at'>): void => {
      this.note = inside.note
      this.view = inside.view
      this.behind = inside.behind
      this.isUnwritten = inside.isUnwritten === true
      this.turns.push(this.place())
    }
    turn({ note, view, behind, isUnwritten })
    return () => { turn(outer) }
  }

  /**
   * Puts the losses of the profile among the entries of `rendered` behind the first `from`, which keep their order:
   * each stands before the first entry whose construct the render reaches later.
   */
  merge(rendered: Findings, from: number, written: Written): Findings {
    if (this.losses.length === 0) return rendered
    const shifts = this.titleShifts()
    const order = new RenderOrder(written, this.section, shifts)
    const losses = this.inCallOrder(order).flatMap(({ entry, node, place, left }) => {
      const at = order.locate(place, left)
      return at === null ? [] : [{ entry, node, at }]
    })
    if (losses.length === 0) return rendered
    if (this.turns.length > 0 || shifts !== null) losses.sort((a, b) => order.compare(a.at, b.at))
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

  /** The losses in the order in which the render reaches their lists, which is the order of its renderer calls. */
  private inCallOrder(order: RenderOrder): readonly FoundLoss[] {
    if (this.losses.every(({ place }) => place.note === null)) return this.losses
    const placed = this.losses.map((loss) => ({ loss, at: { note: loss.place.note, path: [order.shifted(loss.place.at)] } }))
    return placed.sort((a, b) => order.compare(a.at, b.at)).map(({ loss }) => loss)
  }

  /** How far each place moves because a title stands at the other end of its node, or null where none does. */
  private titleShifts(): readonly number[] | null {
    const moved = this.titles.filter(({ metLast, isLast }) => metLast !== isLast())
    if (moved.length === 0) return null
    const steps = new Map<number, number>()
    const add = (at: number, step: number): void => { steps.set(at, (steps.get(at) ?? 0) + step) }
    for (const { from, turn, to } of moved) {
      add(from + 1, to - turn)
      add(turn + 1, from - to)
      add(to + 1, turn - from)
    }
    let shift = 0
    return Array.from({ length: this.met.length + 2 }, (_, at) => shift += steps.get(at) ?? 0)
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
    const places = new MetPlaces(order)
    const openings = new MetPlaces(order)
    for (const { names, opens, made } of wanted) {
      for (const name of names) (opens ? openings : places).want(name)
      if (made !== undefined) places.want(made.extension)
    }
    if (places.isEmpty && openings.isEmpty) return []
    let turn = 0
    let inside: Place = { note: null, view: null, at: 0, behind: null }
    this.met.forEach((node, at) => {
      for (let next = this.turns[turn]; next !== undefined && next.at <= at; next = this.turns[++turn]) inside = next
      places.meet(node, inside, at + 1)
      // Behind what stands before the caption, and before the first node in it.
      if (!openings.isEmpty) openings.meet(node, inside, inside.at + 0.5)
    })
    const found = wanted.map(({ names, opens, inside: at, made }) => {
      const node = names.map((name) => (opens ? openings : places).of(name)).find((list) => list !== undefined)
      return node === undefined && made !== undefined ? { list: places.of(made.extension), at: made.at } : { list: node, at }
    })
    return spread(found.map(({ list }) => list)).map((place, index) => {
      const at = found[index]?.at
      return place === undefined || at === undefined ? place : { ...place, path: [...place.path, at] }
    })
  }
}

interface WantedNode {
  written: Located[]
  sorted?: true
  /** Where the filter met a node that the output does not hold there. */
  other?: Located
}

/** The places of the nodes that entries of the output are about, in the order of the output. */
class MetPlaces {
  private readonly order: RenderOrder
  private readonly found = new Map<Node, WantedNode>()

  constructor(order: RenderOrder) {
    this.order = order
  }

  get isEmpty(): boolean {
    return this.found.size === 0
  }

  want(node: Node): void {
    if (!this.found.has(node)) this.found.set(node, { written: [] })
  }

  /** The filter met `node` at the place `at` of the list or note of `inside`. */
  meet(node: Node, inside: Place, at: number): void {
    const known = this.found.get(node)
    if (known === undefined) return
    const place = { ...inside, at }
    const located = this.order.locate(place, { owner: node, nodes: [node], visit: at, asksForEntry: true })
    if (located === null) known.other ??= { note: place.note, path: [this.order.shifted(place.at)] }
    else known.written.push(located)
  }

  of(node: Node): readonly Located[] | undefined {
    const known = this.found.get(node)
    if (known === undefined || known.written.length === 0) return known?.other === undefined ? undefined : [known.other]
    if (known.sorted === undefined) known.written.sort((a, b) => this.order.compare(a, b))
    known.sorted = true
    return known.written
  }
}

/** One place per entry: a node that stands at several places has its entries spread over them in their order. */
function spread(lists: readonly (readonly Located[] | undefined)[]): (Located | undefined)[] {
  if (!lists.some((list) => list !== undefined && list.length > 1)) return lists.map((list) => list?.[0])
  const totals = new Map<readonly Located[], number>()
  for (const list of lists) if (list !== undefined && list.length > 1) totals.set(list, (totals.get(list) ?? 0) + 1)
  const reached = new Map<readonly Located[], number>()
  return lists.map((list) => {
    const total = list === undefined ? undefined : totals.get(list)
    if (list === undefined || total === undefined) return list?.[0]
    const at = reached.get(list) ?? 0
    reached.set(list, at + 1)
    return list[Math.floor(at * list.length / Math.max(total, list.length))]
  })
}

/** C2-H-201: only the first construct that overran the budget of derived text is reported. */
function withOneBudgetReport(findings: Findings, from: number): Findings {
  const isReport = ({ code }: Diagnostic): boolean => code === 'derived-text-budget'
  const first = findings.entries.findIndex((entry, at) => at >= from && isReport(entry))
  if (first < 0) return findings
  const kept = findings.entries.map((entry, at) => at <= first || !isReport(entry))
  return { ...findings, entries: findings.entries.filter((_, at) => kept[at]), nodes: findings.nodes.filter((_, at) => kept[at]) }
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
  private readonly shifts: readonly number[] | null

  constructor(written: Written, section: number | null, shifts: readonly number[] | null) {
    this.written = written
    this.shifts = shifts
    this.section = section ?? Infinity
    written.notes.forEach((note, at) => { this.ranks.set(note, at) })
  }

  /** The place in the output, or null where it does not hold what is left there. */
  locate({ note, view, at, behind, isUnwritten }: Place, left: Left): Located | null {
    if (isUnwritten === true) return null
    // C2-H-092: a note without a reference is not written.
    if (note !== null && !this.ranks.has(note)) return null
    const path = this.written.locate(view, left, at)
    if (path === null) return null
    if (behind !== null) {
      const block = this.locate(behind.place, behind.block)
      return block === null ? null : { note, path: [...block.path, ...path] }
    }
    return { note, path: this.shifts === null ? path : [this.shifted(path[0] ?? at), ...path.slice(1)] }
  }

  /** The place `at` of the walk in the order of the output. */
  shifted(at: number): number {
    return at + (this.shifts?.[Math.ceil(at)] ?? 0)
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
