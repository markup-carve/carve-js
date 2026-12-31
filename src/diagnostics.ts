// The diagnostics record (C2-A-172, C2-A-173): its entries, and the position each one takes from the node it is about.
import { NODE_SLOTS } from './ast-tables.ts'
import { type DocumentNode, type ExtensionDeclaration, forEachSlot, type IncludeNode, type Node, sourceNode, SOURCE_ORDER } from './ast.ts'
import { COPY_SCOPE } from './snippet-marks.ts'
import type { DiagnosticCode } from './diagnostic-codes.ts'
import { type ByteRange } from './byte-range.ts'

/** C2-A-173: one entry of the diagnostics record. */
export interface Diagnostic {
  /** One of the engine's declared diagnostic codes. */
  code: DiagnosticCode
  severity: 'error' | 'warning' | 'hint' | 'info'
  channel: 'parse' | 'render-loss' | 'lint' | 'import-assessment'
  message: string
  /** The node the entry is about, as an RFC 6901 pointer into the tree. The empty pointer is the document. */
  path?: string
  /** The range of that node in UTF-8 bytes of the source, where the tree carries positions. */
  range?: ByteRange
  /** C2-N-063, C2-N-087: the id of the included file the range is counted in; absent for the top-level document. */
  file?: string
  /** C2-T-020: include directives from the entry file inward. */
  includedBy?: { file?: string, range: ByteRange }[]
}

/** Entries, each with the node it is about, or null for the document. The positions are filled in once, at the end. */
export interface Findings {
  entries: Diagnostic[]
  nodes: (Node | null)[]
  /** The pointer below its node of an entry about a part of the node, such as one key of its `attrs`. */
  steps?: Map<Diagnostic, string>
}

// C2-A-173, C2-N-091: the snippet expansion rewrites the render's tree in place, but a path points into the authored
// tree. A list the expansion changed is walked as it was before, and a node it placed is located at its stand-in.
const AUTHORED_LISTS = new WeakMap<readonly Node[], readonly Node[]>()
// A field, not a map entry: the render places one node per copied node, and a map entry costs more per node.
const STAND_IN = Symbol('stand-in')

/** Keeps `list` as it is now, before its first change by the snippet expansion. */
export function keepAuthoredList(list: readonly Node[]): void {
  if (!AUTHORED_LISTS.has(list)) AUTHORED_LISTS.set(list, [...list])
}

/** Read the label or path as it appeared before snippet expansion. */
export function authoredList(list: readonly Node[]): readonly Node[] {
  return AUTHORED_LISTS.get(list) ?? list
}

/** In the same document, a copied list still locates surviving nodes at their authored indices. */
export function carryAuthoredList(from: readonly Node[], to: readonly Node[]): void {
  const authored = AUTHORED_LISTS.get(from)
  if (authored === undefined || from === to) return
  const copies = new Map<Node, Node>()
  from.forEach((node, at) => copies.set(node, to[at]!))
  AUTHORED_LISTS.set(to, authored.map(node => copies.get(node) ?? node))
}

interface Placed {
  [STAND_IN]?: Node
}

/** Records the authored node that `node`, a node the snippet expansion placed, stands for (C2-N-093). */
export function setStandIn(node: Node & Placed, authored: Node): void {
  node[STAND_IN] = authored
}

/** The authored node a finding on `node` is located at: `node` itself unless the snippet expansion placed it. */
export function standIn(node: Node & Placed): Node {
  const origin: Node & Placed = sourceNode(node)
  return node[STAND_IN] ?? origin[STAND_IN] ?? node
}

// Ranges a renderer found by searching the top-level source, which do not hold for a node of an included file.
const TOP_LEVEL_RANGES = new WeakSet<Diagnostic>()

/** Marks the range of `entry` as found in the top-level source. */
export function markTopLevelRange(entry: Diagnostic): void {
  TOP_LEVEL_RANGES.add(entry)
}

export function addFinding(findings: Findings, node: Node | null, entry: Diagnostic): void {
  findings.entries.push(entry)
  findings.nodes.push(node)
}

/** The node each located entry is about, its pointer, and its place in document order (C2-L-011). */
export type FindingOrder = Map<Diagnostic, FindingPlace>

export interface FindingPlace {
  node: Node | null
  pointer: string
  ordinal: number
  /** The path the entry was given, and its part below the node. */
  path: string
  step: string
}

/** A node on the way down, with the step that leads to it from the node above. The pointer is spelled only for a node that is wanted. */
export interface Frame {
  node: Node
  above: Frame | null
  step: string
  /** C2-N-053: the file of the node, the `file` of the nearest expanded include around it, or undefined for the top level. */
  file: string | undefined
  /** The nearest frame above of an expanded include with a position, which `includedBy` names. */
  include: Frame | null
  pointer: string | undefined
  /** Free for the visitor of `walkPlaces`, which sets it before it meets the nodes below. */
  mark: boolean
}

function pushList(stack: Frame[], list: readonly Node[] | undefined, above: Frame, slot: string, file: string | undefined,
  include: Frame | null): void {
  if (list === undefined) return
  for (let at = list.length - 1; at >= 0; at--) {
    stack.push({ node: list[at]!, above, step: `${slot}/${at}`, file, include, pointer: undefined, mark: false })
  }
}

/**
 * The fields that hold nodes (C2-A-024), and the columns of a table, which are nodes too. With `authored`, a list the
 * snippet expansion changed is walked as it was before, as render findings are located.
 */
function pushSlots(stack: Frame[], frame: Frame, declarations: readonly ExtensionDeclaration[], authored = false): void {
  const node = frame.node
  const expanded = node.type === 'include' && node.children !== undefined
  const file = expanded ? node.file : frame.file
  const include = expanded && node.pos !== undefined ? frame : frame.include
  let count = 0
  forEachSlot(node, (nodes, step, single) => {
    slotLists[count] = nodes
    slotNames[count] = step
    slotSingle[count++] = single
  }, SOURCE_ORDER, declarations)
  // C2-L-011: the last slot goes on the stack first, so the walk visits the nodes in document order.
  for (let at = count - 1; at >= 0; at--) {
    const nodes = slotLists[at]!
    slotLists[at] = NO_NODES
    const step = slotNames[at]!
    if (slotSingle[at]) stack.push({ node: nodes[0]!, above: frame, step, file: frame.file,
      include: frame.include, pointer: undefined, mark: false })
    else {
      const list = authored ? authoredList(nodes) : nodes
      if (step === 'children') pushList(stack, list, frame, step, file, include)
      else pushList(stack, list, frame, step, frame.file, frame.include)
    }
  }
}

// The slots of the node `pushSlots` is at; reused, as the walk visits one node at a time, and emptied so no tree is kept.
const NO_NODES: readonly Node[] = []
const slotLists: (readonly Node[])[] = []
const slotNames: string[] = []
const slotSingle: boolean[] = []

/** The pointer of the node of `frame`: the steps from the document down to it. */
function pointerOf(frame: Frame): string {
  // Each frame keeps its pointer, so the pointers of nested wanted nodes share the work of their common part.
  const chain: Frame[] = []
  let at = frame
  while (at.above !== null && at.pointer === undefined) {
    chain.push(at)
    at = at.above
  }
  let pointer = at.pointer ?? ''
  for (let down = chain.length - 1; down >= 0; down--) {
    pointer = `${pointer}/${chain[down]!.step}`
    chain[down]!.pointer = pointer
  }
  return pointer
}

export interface Place {
  pointer: string
  /** C2-L-011: the place of the node in document order. */
  ordinal: number
  file: string | undefined
  includedBy: NonNullable<Diagnostic['includedBy']>
}

const NOT_INCLUDED: NonNullable<Diagnostic['includedBy']> = []

function inclusionOf(include: Frame | null): NonNullable<Diagnostic['includedBy']> {
  // Read only for its length when empty (placeEntry), so the nodes outside an include share one list.
  if (include === null) return NOT_INCLUDED
  const chain: NonNullable<Diagnostic['includedBy']> = []
  for (let at: Frame | null = include; at !== null; at = at.include) {
    const pos = at.node.pos!
    chain.push({ ...(at.file === undefined ? {} : { file: at.file }),
      range: { startOffset: pos.startOffset, endOffset: pos.endOffset } })
  }
  return chain.reverse()
}

/** The place of the node of `frame`, the `ordinal`th of the walk. */
export function placeOf(frame: Frame, ordinal: number): Place {
  return { pointer: pointerOf(frame), ordinal, file: frame.file, includedBy: inclusionOf(frame.include) }
}

function rootFrame(document: DocumentNode): Frame {
  return { node: document, above: null, step: '', file: undefined, include: null, pointer: undefined, mark: false }
}

/**
 * C2-A-142: the include whose file the position of the node of `frame` counts in, null for the top-level document.
 * Undefined where the node stands in that include: only a title copied out of it has another one.
 */
function copiedFrom(frame: Frame): IncludeNode | null | undefined {
  if (frame.node.pos === undefined) return undefined
  for (let at: Frame | null = frame; at !== null && at.node.type !== 'include'; at = at.above) {
    const origin = COPY_SCOPE.get(at.node)
    if (origin !== undefined) return origin === frame.include?.node || (origin === null && frame.file === undefined) ? undefined : origin
  }
  return undefined
}

/** The pointer and the file of each node of `wanted` that stands in the tree below `document`. */
function pointers(document: DocumentNode, wanted: Set<Node>): Map<Node, Place> {
  const found = new Map<Node, Place>()
  const stack: Frame[] = [rootFrame(document)]
  // C2-N-063: a copied title names the file of its heading, whose include can stand behind the copy.
  const includes = new Map<IncludeNode, Frame>()
  const copies: { place: Place, include: IncludeNode }[] = []
  const missing = new Set<IncludeNode>()
  const placed = (frame: Frame): Place => {
    const place = placeOf(frame, ordinal)
    const include = copiedFrom(frame)
    if (include === undefined) return place
    if (include !== null) {
      copies.push({ place, include })
      if (!includes.has(include)) missing.add(include)
      // Of two inclusions of one file, the one that a transform replaced is never found, and the place stands.
      if (frame.node.pos?.file === frame.file) return place
    }
    return Object.assign(place, { file: frame.node.pos?.file, includedBy: NOT_INCLUDED })
  }
  let ordinal = 0
  while (stack.length > 0 && (found.size < wanted.size || missing.size > 0)) {
    const frame = stack.pop()!
    if (frame.node.type === 'include') {
      includes.set(frame.node, frame)
      missing.delete(frame.node)
    }
    if (wanted.has(frame.node)) found.set(frame.node, placed(frame))
    const origin = sourceNode(frame.node)
    if (wanted.has(origin) && !found.has(origin)) found.set(origin, placed(frame))
    ordinal++
    pushSlots(stack, frame, document.extensions ?? [], true)
  }
  for (const { place, include } of copies) {
    const frame = includes.get(include)
    if (frame !== undefined) place.includedBy = inclusionOf(frame.node.pos === undefined ? frame.include : frame)
  }
  return found
}

/**
 * Visits every node below `document` in the order in which `locateFindings` walks them, each with its ordinal: the
 * frame of a node is visited before the frames of the nodes below it.
 */
export function walkPlaces(document: DocumentNode, visit: (frame: Frame, ordinal: number) => void): void {
  const declarations = document.extensions ?? []
  const stack: Frame[] = [rootFrame(document)]
  for (let ordinal = 0; stack.length > 0; ordinal++) {
    const frame = stack.pop()!
    visit(frame, ordinal)
    pushSlots(stack, frame, declarations)
  }
}

/**
 * C2-A-173: gives every entry its position: the pointer of its node, and the byte range of that
 * node where it has one. An entry about the document, or about a node that is not in the tree,
 * points at the document. The tree is walked once, and only when there is an entry.
 */
export function locateFindings(document: DocumentNode, findings: Findings, order?: FindingOrder): Diagnostic[] {
  const { entries, nodes } = findings
  if (entries.length === 0) return entries
  const wanted = new Set<Node>()
  nodes.forEach((node) => {
    if (node !== null) wanted.add(standIn(node))
  })
  return placeFindings(findings, pointers(document, wanted), order === undefined ? undefined : (entry, place) => {
    order.set(entry, place)
  })
}

/** `locateFindings` with the places of the nodes of `findings` found already. */
export function placeFindings(findings: Findings, found: ReadonlyMap<Node, Place>,
  record?: (entry: Diagnostic, place: FindingPlace) => void): Diagnostic[] {
  const { entries, nodes } = findings
  entries.forEach((entry, at) => {
    const about = nodes[at] ?? null
    const node = about === null ? null : standIn(about)
    const place = node === null ? undefined : found.get(node)
    const located = placeAt(entry, node, place, findings.steps?.get(entry) ?? '')
    record?.(entry, located)
  })
  return entries
}

/** Gives `entry` the position of `node` at `place`, or of the document without one, and `step` below it. */
export function placeAt(entry: Diagnostic, node: Node | null, place: Place | undefined, step: string): FindingPlace {
  entry.path = (place?.pointer ?? '') + step
  if (place === undefined) return { node: null, pointer: '', ordinal: 0, path: entry.path, step }
  placeEntry(entry, node!, place)
  return { node, pointer: place.pointer, ordinal: place.ordinal, path: entry.path, step }
}

function placeEntry(entry: Diagnostic, node: Node, place: Place): void {
  // C2-N-063: a node of an included file is ranged in that file, by its own position.
  if (place.file !== undefined && TOP_LEVEL_RANGES.has(entry)) delete entry.range
  const pos = node.pos
  if (pos !== undefined && entry.range === undefined) entry.range = { startOffset: pos.startOffset, endOffset: pos.endOffset }
  // C2-N-063: the range is counted in the file of the node, which the include around it names.
  if (place.file !== undefined) {
    entry.file = place.file
    if (place.includedBy.length > 0) entry.includedBy = place.includedBy
  }
}

const INDEX = /^(?:0|[1-9][0-9]*)$/

/**
 * C2-L-011 order of `path`: per node on the way down, 1, the rank of its slot and its index; a trailing 0
 * when the rest names a field of the last node, which so comes before the nodes in its slots.
 */
function pathKey(document: DocumentNode, path: string, declarations: readonly ExtensionDeclaration[]): number[] {
  const segments = path === '' ? [] : path.slice(1).split('/')
  const key: number[] = []
  let node: Node = document
  for (let at = 0; at < segments.length;) {
    const step = slotStep(node, segments, at, declarations)
    if (step === undefined) {
      key.push(0)
      break
    }
    key.push(1, step.rank, step.index)
    node = step.next
    at += step.used
  }
  return key
}

/** The node below `node` that `segments` name from `at` on, or undefined when they name a field of `node`. */
function slotStep(node: Node, segments: readonly string[], at: number, declarations: readonly ExtensionDeclaration[]):
  { next: Node, used: number, rank: number, index: number } | undefined {
  let found: { next: Node, used: number, rank: number, index: number } | undefined
  let slot = 0
  forEachSlot(node, (nodes, step, single) => {
    slot++
    if (found !== undefined) return
    const steps = step.split('/')
    for (let part = 0; part < steps.length; part++) if (segments[at + part] !== steps[part]) return
    const token = single ? '0' : segments[at + steps.length]
    if (token === undefined || !INDEX.test(token) || Number(token) >= nodes.length) return
    found = { next: nodes[Number(token)]!, used: steps.length + (single ? 0 : 1), rank: slot, index: Number(token) }
  }, SOURCE_ORDER, declarations)
  return found
}

/**
 * The document-order keys of `entries` from the places their nodes were located at: twice the place, plus one
 * for a field of the node. Null when a path is not its node's pointer, or that pointer and a field of the node.
 */
function placedKeys(document: DocumentNode, entries: readonly Diagnostic[],
  places: readonly (FindingPlace | undefined)[], declarations: readonly ExtensionDeclaration[]): number[] | null {
  const keys: number[] = []
  for (let at = 0; at < entries.length; at++) {
    const key = placedKey(document, entries[at]!, places[at], declarations)
    if (key === null) return null
    keys.push(key)
  }
  return keys
}

function placedKey(document: DocumentNode, entry: Diagnostic, place: FindingPlace | undefined,
  declarations: readonly ExtensionDeclaration[]): number | null {
  const path = entry.path ?? ''
  const pointer = place?.pointer ?? ''
  const ordinal = place?.ordinal ?? 0
  // A path left as located is compared by identity: pointers of nested nodes are long, and reading them is quadratic.
  let rest: string
  if (place !== undefined && path === place.path) rest = place.step
  else if (path.startsWith(pointer)) rest = path.slice(pointer.length)
  else return null
  if (rest === '') return 2 * ordinal
  if (rest[0] !== '/') return null
  const node = place?.node ?? document
  if (startsSlot(rest, node.type) && slotStep(node, rest.slice(1).split('/'), 0, declarations) !== undefined) return null
  return 2 * ordinal + 1
}

const SLOT_HEADS = new Map<string, readonly string[]>()

/** Whether `rest` starts with the first segment of a slot a node of `type` can have; otherwise it names a field. */
function startsSlot(rest: string, type: string): boolean {
  let heads = SLOT_HEADS.get(type)
  if (heads === undefined) {
    SLOT_HEADS.set(type, heads = [...new Set((NODE_SLOTS.get(type) ?? []).map((path) => `/${path.split('.')[0]!}`))])
  }
  for (const head of heads) {
    if (rest.startsWith(head) && (rest.length === head.length || rest.charCodeAt(head.length) === 0x2f)) return true
  }
  return false
}

function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let at = 0; at < a.length && at < b.length; at++) if (a[at] !== b[at]) return a[at]! - b[at]!
  return a.length - b.length
}

/**
 * C2-W-158: the writer's entries on a supplied tree in document order of their paths (C2-L-011). Entries
 * the order does not decide (two fields of one node, one path) keep the order in which they were found.
 */
export function inDocumentOrder(document: DocumentNode, entries: Diagnostic[], order?: FindingOrder): Diagnostic[] {
  if (entries.length < 2) return entries
  return inPlacedOrder(document, entries, order === undefined ? undefined : entries.map((entry) => order.get(entry)))
}

/** `entries` in document order of the places beside them, or null where a place does not decide an entry's order. */
export function byPlaces(document: DocumentNode, entries: Diagnostic[],
  places: readonly (FindingPlace | undefined)[]): Diagnostic[] | null {
  if (entries.length < 2) return entries
  const placed = placedKeys(document, entries, places, document.extensions ?? [])
  if (placed === null) return null
  const at = entries.map((_, index) => index)
  at.sort((a, b) => placed[a]! - placed[b]! || a - b)
  return at.map((index) => entries[index]!)
}

/** `inDocumentOrder` with the place of each entry beside it, undefined for one that has none. */
export function inPlacedOrder(document: DocumentNode, entries: Diagnostic[],
  places?: readonly (FindingPlace | undefined)[]): Diagnostic[] {
  if (entries.length < 2) return entries
  const declarations = document.extensions ?? []
  const placed = places === undefined ? null : byPlaces(document, entries, places)
  if (placed !== null) return placed
  const keyed = entries.map((entry, at) => ({ entry, at, key: pathKey(document, entry.path ?? '', declarations) }))
  keyed.sort((a, b) => compareKeys(a.key, b.key) || a.at - b.at)
  return keyed.map(({ entry }) => entry)
}
