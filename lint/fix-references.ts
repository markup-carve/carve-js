// The references of a document that a fix pass must keep: what each one resolves to, and which text is its label.
import { DEFINITION_TYPES, forEachSlot, type DocumentNode, type Node } from '../src/ast.ts'
import { type EditMap, type Region } from './fix-map.ts'

/** A byte offset of the source, or `file:offset` in an included file, which no fix moves. */
type Place = number | string

/** A resolved link, image, footnote reference, abbreviation or cross-reference. */
interface Use {
  /** A link, autolink or cross-reference inside a link is written as its text, so it is a type of its own. */
  type: Node['type'] | 'nested link'
  /** The label it shares with its definition and with the other uses, or the id it names. */
  group: string
  at: Place
  /** Absent in an included file, and where it names an id: no fix changes a label there. */
  label: Region | undefined
  /** Absent in an included file. */
  whole: Region | undefined
  /** Where the definition or the heading starts that it resolves to. */
  target: Place | undefined
  /** The target of the link around a nested one. */
  outer?: Place | undefined
}

export interface References {
  /** In source order; those of included files stand last. */
  uses: Use[]
  /** The range of each definition label or heading that a use resolves to, by group. */
  targets: ReadonlyMap<string, Region>
  /** The ranges of all definition labels and headings. */
  anchors: Region[]
}

function subtree(root: Node, extensions: DocumentNode['extensions']): Node[] {
  const found: Node[] = []
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node)
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) }, undefined, extensions)
  }
  return found
}

function inOrder(found: Node[]): Node[] {
  const order = (node: Node): number => region(node)?.start ?? Number.MAX_SAFE_INTEGER
  return found.sort((a, b) => order(a) - order(b))
}

function region({ pos }: Node): Region | undefined {
  return pos === undefined || pos.file !== undefined ? undefined : { start: pos.startOffset, end: pos.endOffset }
}

function groupOf(node: Node): string {
  return 'key' in node && 'namespace' in node ? `${node.namespace}:${node.key}` : ''
}

/** A definition up to its content, which is no part of the label. */
function definitionLabel(node: Node): Region | undefined {
  const whole = region(node)
  const content = 'children' in node ? node.children?.[0]?.pos : undefined
  return whole && { start: whole.start, end: content?.startOffset ?? whole.end }
}

/** The text of a full reference is no part of its label. */
function useLabel(node: Node, whole: Region, bytes: Uint8Array): Region {
  if ((node.type !== 'link' && node.type !== 'image') || node.refForm !== 'full') return whole
  for (let at = whole.end - 1; at > whole.start; at--) {
    if (bytes[at] === 0x5b && bytes[at - 1] === 0x5d) return { start: at, end: whole.end }
  }
  return whole
}

function fragment(href: string | undefined): string | undefined {
  if (!href?.startsWith('#')) return undefined
  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return href.slice(1)
  }
}

function destination(node: Node): string | undefined {
  if (node.type === 'link' || node.type === 'autolink') return node.href
  return node.type === 'image' ? node.refForm && node.src : undefined
}

/** The heading id a cross-reference or a link without a label names. */
function namedId(node: Node): string | undefined {
  if (node.type === 'xref') return node.namespace === 'heading' ? node.key : undefined
  return node.type === 'link' && node.refForm === undefined ? fragment(node.href) : undefined
}

/** A link with its destination behind it has no label, but a reference around it can end it. */
function labeled(node: Node): boolean {
  return node.type !== 'autolink' && (node.type !== 'link' || node.refForm !== undefined)
}

const READ: ReadonlySet<string> =
  new Set(['heading', ...DEFINITION_TYPES, 'link', 'autolink', 'image', 'footnote_ref', 'abbreviation', 'xref'])

const NESTED: readonly Node['type'][] = ['link', 'autolink', 'xref']

function resolves(node: Node, defined: boolean): boolean {
  if (node.type === 'footnote_ref') return defined
  return node.type === 'abbreviation' || destination(node) !== undefined
}

function setFirst<T>(map: Map<string, T>, key: string | undefined, value: T | undefined): void {
  if (key !== undefined && value !== undefined && !map.has(key)) map.set(key, value)
}

function place({ pos }: Node): Place | undefined {
  return pos?.file === undefined ? pos?.startOffset : `${pos.file}:${pos.startOffset}`
}

function anchorRegion(node: Node): Region | undefined {
  return node.type === 'heading' ? region(node) : definitionLabel(node)
}

/** The first heading of each id, and the first definition of each group in each file. */
interface Anchors { headings: Map<string, Node>, definitions: Map<string, Node>, ranges: Region[] }

function inFile(file: string | undefined, group: string): string {
  return `${file ?? ''}\n${group}`
}

function readAnchors(all: readonly Node[]): Anchors {
  const anchors: Anchors = { headings: new Map(), definitions: new Map(), ranges: [] }
  for (const node of all) {
    if (node.type === 'heading') setFirst(anchors.headings, node.attrs?.id ?? node.generatedId, node)
    else if (DEFINITION_TYPES.includes(node.type)) setFirst(anchors.definitions, inFile(node.pos?.file, groupOf(node)), node)
    else continue
    const range = anchorRegion(node)
    if (range !== undefined) anchors.ranges.push(range)
  }
  return anchors
}

/**
 * C2-N-054: a definition is looked up in the file of the use, then outward. One in a file between it and the source is
 * left out, as no fix changes either.
 */
function definitionOf({ pos }: Node, group: string, { definitions }: Anchors): Node | undefined {
  if (group === '') return undefined
  return definitions.get(inFile(pos?.file, group)) ?? definitions.get(inFile(undefined, group))
}

/** The use a node is, if it resolves, and the definition or heading it resolves to. */
function readUse(node: Node, anchors: Anchors, bytes: Uint8Array): { use: Use, target: Node | undefined } | null {
  const at = place(node)
  if (at === undefined) return null
  const { type } = node
  const id = namedId(node)
  const named = anchors.headings.get(id ?? '')
  if (named !== undefined) return { use: { type, group: `id:${id}`, at, label: undefined, whole: region(node), target: place(named) }, target: named }
  const group = groupOf(node)
  const definition = definitionOf(node, group, anchors)
  if (!resolves(node, definition !== undefined)) return null
  const target = definition ?? anchors.headings.get(fragment(destination(node)) ?? '')
  const whole = region(node)
  const label = whole && labeled(node) ? useLabel(node, whole, bytes) : undefined
  return { use: { type, group, at, label, whole, target: target && place(target) }, target }
}

/** The heading that the destination of a definition names. */
function definitionUse(node: Node, anchors: Anchors): Use | null {
  const at = place(node)
  const id = node.type === 'link_reference_definition' ? fragment(node.href) : undefined
  const target = anchors.headings.get(id ?? '')
  if (at === undefined || target === undefined) return null
  return { type: node.type, group: `id:${id}`, at, label: undefined, whole: region(node), target: place(target) }
}

/** Makes a link inside a link a nested one, or notes the use as the link around the nodes in it. */
function nest(node: Node, use: Use, linkAround: Map<Node, Use>, extensions: DocumentNode['extensions']): void {
  const around = linkAround.get(node)
  if (around !== undefined && NESTED.includes(node.type)) {
    use.type = 'nested link'
    use.outer = around.target
  } else if (node.type === 'link') {
    for (const inside of subtree(node, extensions)) if (inside !== node) linkAround.set(inside, use)
  }
}

/** With `throughDefinitions`, a definition that a link takes is a use of the heading it names; those uses stand last. */
export function readReferences(document: DocumentNode, bytes: Uint8Array, throughDefinitions = false): References {
  const all = inOrder(subtree(document, document.extensions).filter(({ type }) => READ.has(type)))
  const anchors = readAnchors(all)
  const uses: Use[] = []
  const targets = new Map<string, Region>()
  const linkAround = new Map<Node, Use>()
  const taken = new Set<Node>()
  for (const node of all) {
    const read = readUse(node, anchors, bytes)
    if (read === null) continue
    const { use } = read
    nest(node, use, linkAround, document.extensions)
    uses.push(use)
    if (read.target !== undefined) setFirst(targets, use.group, anchorRegion(read.target))
    if (throughDefinitions && node.type === 'link' && read.target !== undefined) taken.add(read.target)
  }
  uses.push(...[...taken].map((node) => definitionUse(node, anchors)).filter((use) => use !== null))
  return { uses, targets, anchors: anchors.ranges }
}

/** Where a place of the source may stand after the passes: before or after a text inserted at it. */
function places(place: Place, passes: readonly EditMap[]): [Place, Place] | null {
  if (typeof place === 'string') return [place, place]
  let before = place
  let after = place
  for (const pass of passes) {
    if (pass.replaces(before) || pass.replaces(after)) return null
    before = pass.before(before)
    after = pass.after(after)
  }
  return [before, after]
}

/** A target that a fix rewrote has no place to compare. */
function sameTarget(use: Use, found: Use, passes: readonly EditMap[]): boolean {
  if (use.target === undefined) return true
  if (found.target === undefined) return false
  return places(use.target, passes)?.includes(found.target) ?? true
}

export interface LostUse {
  group: string
  /** Its place in the fixed source, or in the source where the fixes replaced the text around it; past the end for one in an
   *  included file. */
  at: number
  /** The definition label or heading that has taken the reference over, or that makes a link of the text around it. */
  taker: Region | undefined
  /** A link now stands around it. */
  inLink: boolean
  /** Its label in the source, or all of one without a label. An edit beside it can end it, as in `HTML~~x~~`. */
  label: Region | undefined
}

/** Finds the definition label or heading of the source that stands at a place of the fixed source. */
function anchorFinder(before: References, passes: readonly EditMap[]): (place: Place) => Region | undefined {
  let byPlace: Map<Place, Region> | undefined
  return (place) => {
    byPlace ??= new Map(before.anchors.flatMap((anchor) => (places(anchor.start, passes) ?? []).map((at) => [at, anchor] as const)))
    return byPlace.get(place)
  }
}

function countUses(uses: readonly Use[]): Map<string, number> {
  const result = new Map<string, number>()
  for (const use of uses) {
    const key = `${use.type}:${use.group}`
    result.set(key, (result.get(key) ?? 0) + 1)
  }
  return result
}

function lostUse({ group, label, whole }: Use, at: Place, taker?: Region, inLink = false): LostUse {
  return { group, at: typeof at === 'number' ? at : Number.MAX_SAFE_INTEGER, taker, inLink, label: label ?? whole }
}

/** The uses by type and place. A file that is included twice has two at one place, in the same order before and after. */
function usesByPlace(uses: readonly Use[]): Map<string, Use[]> {
  const result = new Map<string, Use[]>()
  for (const use of uses) {
    const key = `${use.type}:${use.at}`
    const same = result.get(key)
    if (same === undefined) result.set(key, [use])
    else same.push(use)
  }
  return result
}

/** The references of `before` that the fixed document no longer resolves to the same target. */
export function lostUses(before: References, after: References, passes: readonly EditMap[]): LostUse[] {
  const byPlace = usesByPlace(after.uses)
  const anchorAt = anchorFinder(before, passes)
  const lost: LostUse[] = []
  const moved: Use[] = []
  for (const use of before.uses) {
    const at = places(use.at, passes)
    if (at === null) {
      moved.push(use)
      continue
    }
    const found = byPlace.get(`${use.type}:${at[0]}`)?.shift() ?? byPlace.get(`${use.type}:${at[1]}`)?.shift()
    if (found !== undefined && sameTarget(use, found, passes)) continue
    const nested = at.map((place) => byPlace.get(`nested link:${place}`)?.[0]?.outer)
    const other = found?.target ?? nested[0] ?? nested[1]
    lost.push(lostUse(use, at[0], other === undefined ? undefined : anchorAt(other), found === undefined))
  }
  // A rewritten block has no offsets to follow, but the rewrite keeps each label in it.
  const left = countUses([...byPlace.values()].flat())
  for (const use of moved) {
    const key = `${use.type}:${use.group}`
    const count = left.get(key) ?? 0
    if (count === 0) lost.push(lostUse(use, use.at))
    else left.set(key, count - 1)
  }
  return lost
}

/** Text that no fix may touch, as disjoint regions in order. */
export class ProtectedText {
  readonly regions: Region[] = []

  constructor(regions: readonly Region[]) {
    for (const next of [...regions].sort((a, b) => a.start - b.start)) {
      const last = this.regions.at(-1)
      if (last !== undefined && next.start < last.end) last.end = Math.max(last.end, next.end)
      else this.regions.push({ ...next })
    }
  }

  /** The range starts or ends in a region. One around a whole region, such as bold text around a link, keeps the label. */
  touches(start: number, end: number): boolean {
    return this.#holds(start) || (end > start && this.#holds(end - 1))
  }

  /** The regions after a pass, or null where the pass rewrote a block around one. */
  moved(pass: EditMap): ProtectedText | null {
    const regions: Region[] = []
    for (const old of this.regions) {
      const next = pass.region(old)
      if (next === null) return null
      regions.push(next)
    }
    return new ProtectedText(regions)
  }

  #holds(offset: number): boolean {
    let low = 0
    let high = this.regions.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if ((this.regions[middle]?.start ?? 0) <= offset) low = middle + 1
      else high = middle
    }
    return (this.regions[low - 1]?.end ?? -1) > offset
  }
}

const MAX_EDGE = 64

/** A label with up to `width` bytes of its line on each side. */
function edge(source: Uint8Array, label: Region, width: number): Region {
  let { start, end } = label
  while (start > 0 && label.start - start < width && source[start - 1] !== 0x0a) start--
  while (end < source.length && end - label.end < width && source[end] !== 0x0a) end++
  return { start, end }
}

/** The labels that stay as they are. Keeping one keeps the labels of the references written inside it. */
export class KeptLabels {
  readonly #references: References
  readonly #uses = new Map<string, Use[]>()
  readonly #groups = new Set<string>()
  readonly #takers = new Set<Region>()
  /** Uses by their start, with the bytes kept on each side. */
  readonly #edges = new Map<number, { label: Region, width: number }>()
  #widened = 0

  constructor(references: References) {
    this.#references = references
    for (const use of references.uses) {
      const uses = this.#uses.get(use.group)
      if (uses === undefined) this.#uses.set(use.group, [use])
      else uses.push(use)
    }
  }

  /** Whether any of the text was not kept before. A lost use keeps its label, then the one that took it over, then more
   *  of the text around it; one in a link starts with the label of that link. */
  add(lost: readonly LostUse[]): boolean {
    const before = this.#size()
    const groups = new Set(this.#groups)
    const takers = new Set(this.#takers)
    for (const { group, taker, inLink, label } of lost) {
      const newTaker = taker !== undefined && !takers.has(taker)
      if (!groups.has(group) && !(newTaker && inLink)) this.#addGroup(group)
      else if (newTaker) this.#addTaker(taker)
      else if (label !== undefined) this.#widen(label)
    }
    return this.#size() > before
  }

  addAll(): boolean {
    const before = this.#size()
    for (const group of this.#uses.keys()) this.#addGroup(group)
    for (const anchor of this.#references.anchors) this.#takers.add(anchor)
    return this.#size() > before
  }

  text(source: Uint8Array): ProtectedText {
    const edges = [...this.#edges.values()].map(({ label, width }) => edge(source, label, width))
    return new ProtectedText([...this.#takers, ...edges, ...[...this.#groups].flatMap((group) => this.#labels(group))])
  }

  #size(): number {
    return this.#groups.size + this.#takers.size + this.#widened
  }

  #widen(label: Region): void {
    const width = (this.#edges.get(label.start)?.width ?? 0) * 4 || 1
    if (width > MAX_EDGE) return
    this.#edges.set(label.start, { label, width })
    this.#widened++
  }

  #addTaker(taker: Region): void {
    if (this.#takers.has(taker)) return
    this.#takers.add(taker)
    for (const use of this.#within(taker)) this.#addGroup(use.group)
  }

  #addGroup(first: string): void {
    const pending = [first]
    for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
      if (this.#groups.has(group)) continue
      this.#groups.add(group)
      for (const label of this.#labels(group)) {
        for (const use of this.#within(label)) if (!this.#groups.has(use.group)) pending.push(use.group)
      }
    }
  }

  #labels(group: string): Region[] {
    const labels = (this.#uses.get(group) ?? []).map((use) => use.label)
    return [...labels, this.#references.targets.get(group)].filter((label) => label !== undefined)
  }

  *#within(label: Region): Iterable<Use> {
    const { uses } = this.#references
    const start = (use: Use | undefined): number => typeof use?.at === 'number' ? use.at : Number.MAX_SAFE_INTEGER
    let low = 0
    let high = uses.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (start(uses[middle]) < label.start) low = middle + 1
      else high = middle
    }
    for (let at = low; at < uses.length; at++) {
      const use = uses[at]
      if (use === undefined || start(use) >= label.end) return
      yield use
    }
  }
}
