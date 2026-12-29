// C2-W-117: beside another loss a mention or a tag can read back as text, or as another name, without a report. What the
// writer spells for a tree is laid beside its source, so a name that a copied citation gives is none of the tree. Where a name
// seems to be lost, a write of the same tree with names that all differ tells which ones are.
import { buildSource } from './ast-blocks.ts'
import {
  type DocumentNode, forEachSlot, isQualifiedExtension, type MentionNode, type Node, nodeAt, SOURCE_ORDER, type TagNode,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { shownOf } from './write-live-constructs.ts'
import { partsBefore, partsBehind } from './write-live-nodes.ts'
import { SharedLetters } from './write-live-order.ts'
import { lostTitles } from './write-lost-titles.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { holdsFallback } from './write-state.ts'

type NameNode = MentionNode | TagNode

/** A mention or a tag, and how many letters stand in front of it. */
interface Name {
  node: NameNode
  at: number
}

/** A name of a supplied tree. */
interface TreeName extends Name {
  path: string
}

/** The letters of a tree or a source, with the marks of names, and the names in it. */
interface Spelled<Found extends Name> {
  letters: string
  names: Found[]
}

/** What the writer spells for a tree. */
interface SpelledTree extends Spelled<TreeName> {
  /** Where the values start and end that can read back as names of their own. They are in order. */
  givers: [start: number, end: number][]
}

/** The place of a name in a part that is not written. */
const NOWHERE = -1

/** All but letters and the marks of names. */
const NOT_KEPT = /[^\p{L}\p{N}@#]+/gu

function isName(node: Node): node is NameNode {
  return node.type === 'mention' || node.type === 'tag'
}

/** What the writer puts in front of the children of the definition `node`. */
function spelledForDefinition(node: Node): string[] | undefined {
  if (node.type === 'link_reference_definition') return [node.key, node.href, node.tooltip ?? '']
  if (node.type === 'abbreviation_def') return [node.key, node.expansion]
  if (node.type === 'citation_definition') return [node.key]
  return undefined
}

/** What the writer puts in front of the children of `node`. */
function spelledBefore(node: Node): string[] {
  if (node.type === 'mention') return [`@${node.target}`]
  if (node.type === 'tag') return [`#${node.name}`]
  if (node.type === 'smart_punctuation') return [node.source]
  if (node.type === 'block_extension') return [node.source?.name ?? '', node.source?.body ?? '']
  if (node.type === 'critic_comment') return [`#${node.value}#`]
  if (node.type === 'raw_block') return [node.format, node.value]
  if (node.type === 'include') return [node.path]
  return spelledForDefinition(node) ?? partsBefore(node)
}

/** Whether the writer writes the slot `step` of `node`, which it writes the fallback of where it is `isLeftOut`. */
function writesSlot(node: Node, step: string, isLeftOut: boolean): boolean {
  if (!isLeftOut) return writesSlotOf(node, step)
  return step === ('fallback' in node && node.fallback !== undefined ? 'fallback' : 'children')
}

/**
 * What the writer spells for `root`, in the order of the source. The extensions at `leftOut` give way to their fallback, and
 * a comment or a title at `lost` spells nothing.
 */
function spelledBy(root: DocumentNode, leftOut: ReadonlySet<string>, lost: ReadonlySet<string>): SpelledTree {
  const parts: string[] = []
  const names: TreeName[] = []
  const givers: [start: number, end: number][] = []
  const steps: (string | number)[] = ['']
  let length = 0
  let isLost = false
  const add = (node: Node, spelled: readonly string[]): void => {
    if (isLost) return
    const start = length
    for (const value of spelled) {
      const part = value.replaceAll(NOT_KEPT, '')
      parts.push(part)
      length += part.length
    }
    if (length > start && !isName(node)) givers.push([start, length])
  }
  const visit = (node: Node): void => {
    const isLeftOut = leftOut.size > 0 && isQualifiedExtension(node) && leftOut.has(steps.join('/'))
    if (isName(node)) names.push({ node, path: steps.join('/'), at: isLost ? NOWHERE : length })
    if (!isLeftOut && !(node.type === 'comment' && lost.has(steps.join('/')))) add(node, spelledBefore(node))
    if (node.type === 'text') return
    forEachSlot(node, (nodes, step, single) => {
      if (nodes.length === 0 || !writesSlot(node, step, isLeftOut)) return
      steps.push(step)
      const wasLost = isLost
      if (step === 'title' && lost.has(steps.join('/'))) isLost = true
      nodes.forEach((child, at) => {
        if (!single) steps.push(at)
        visit(child)
        if (!single) steps.pop()
      })
      isLost = wasLost
      steps.pop()
    }, SOURCE_ORDER, root.extensions)
    if (!isLeftOut) add(node, partsBehind(node))
  }
  visit(root)
  return { letters: parts.join(''), names, givers }
}

/** The names in the parse `root` of `source`. One without a place of its own stands behind the last letter. */
function namesIn(source: string, root: DocumentNode): Spelled<Name> {
  const found: { node: NameNode, byte: number }[] = []
  const visit = (node: Node): void => {
    if (isName(node)) found.push({ node, byte: node.pos?.startOffset ?? Infinity })
    else if (node.type !== 'text') {
      forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(visit) }, SOURCE_ORDER, root.extensions)
    }
  }
  visit(root)
  const cursor = new ByteCursor(source)
  const parts: string[] = []
  let [length, from] = [0, 0]
  const names = found.sort((a, b) => a.byte - b.byte).map(({ node, byte }) => {
    const to = byte === Infinity ? source.length : cursor.stringOffset(byte)
    const part = source.slice(from, to).replaceAll(NOT_KEPT, '')
    parts.push(part)
    length += part.length
    from = to
    return { node, at: length }
  })
  parts.push(source.slice(from).replaceAll(NOT_KEPT, ''))
  return { letters: parts.join(''), names }
}

function keyOf(node: NameNode): string {
  return `${node.type} ${shownOf(node)}`
}

/** Whether `back` has the letters of `tree` and each of its names. What a copied source gives can stand beside them. */
function holdsAll(tree: SpelledTree, back: Spelled<Name>): boolean {
  if (tree.letters !== back.letters) return false
  const found = new Map(back.names.map(({ node, at }) => [at, node]))
  return tree.names.every(({ node, at }) => {
    const other = found.get(at)
    return other !== undefined && keyOf(other) === keyOf(node)
  })
}

const SIGN = /[@#]/gu

/** How much of a name tells it from what another node spells: the sign and three more characters. */
const START = 4

/** The names in a tree or in a parse. */
interface Counted {
  /** How often each name stands there. */
  counts: Map<string, number>
  /** The signs of other nodes, each with what stands behind it up to `START`. */
  signed: Set<string>
}

function signOf(node: NameNode): string {
  return node.type === 'tag' ? '#' : '@'
}

/** The parts of the source of `node` that can hold a sign. The one in front of a mention or a tag is its own. */
function signedParts(node: Node): string[] {
  if (node.type === 'text') return [node.value]
  if (isName(node)) return [shownOf(node), ...partsBehind(node)]
  if (node.type === 'caption_number') return ['#']
  const parts = [...spelledBefore(node), ...partsBehind(node)]
  // The writer puts a sign in front of an id, and in front of the key of a reference to a heading.
  if (node.attrs?.id !== undefined) parts.push(`#${node.attrs.id}`)
  if (node.type === 'xref') parts.push(...spelledBefore(node).map((part) => `#${part}`))
  return parts
}

function countsIn(root: DocumentNode, partsOf: (node: Node) => readonly string[]): Counted {
  const counts = new Map<string, number>()
  const signed = new Set<string>()
  const visit = (node: Node): void => {
    for (const part of partsOf(node)) {
      if (!part.includes('@') && !part.includes('#')) continue
      for (const { index } of part.matchAll(SIGN)) signed.add(part.slice(index, index + START))
    }
    if (isName(node)) {
      const key = signOf(node) + shownOf(node)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    if (node.type === 'text') return
    forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(visit) }, SOURCE_ORDER, root.extensions)
  }
  visit(root)
  return { counts, signed }
}

/** Whether one of the signs `signed` can start a name that `counts` still holds. The text behind a part can go on with the name. */
function canGive({ counts, signed }: Counted): boolean {
  if (signed.size === 0) return false
  const lengths = Array.from({ length: START }, (_, at) => at + 1)
  const starts = new Set([...counts].flatMap(([name, count]) => count > 0 ? [name.slice(0, START)] : []))
  const open = new Set([...starts].flatMap((start) => lengths.map((length) => start.slice(0, length))))
  return [...signed].some((sign) =>
    (sign.length < START && open.has(sign)) || lengths.some((length) => starts.has(sign.slice(0, length))))
}

/**
 * Whether each name of `document` without a report is surely in the source that reads as `read`. If nothing else in the tree
 * can spell one of its names, each such name of the source is one of the tree, so it is enough to count them.
 */
function countsAgree(document: DocumentNode, read: DocumentNode, diagnostics: readonly Diagnostic[]): boolean {
  const tree = countsIn(document, signedParts)
  for (const path of new Set(diagnostics.map(({ path = '' }) => path.replace(/\/(?:target|name)$/u, '')))) {
    const node = nodeAt(document, path)
    if (node === null || !isName(node)) continue
    const key = signOf(node) + shownOf(node)
    tree.counts.set(key, (tree.counts.get(key) ?? 0) - 1)
    // With the text behind it, a reported name can read as another one of the tree.
    tree.signed.add(key.slice(0, START))
  }
  if (canGive(tree)) return false
  const { counts } = countsIn(read, () => [])
  return [...tree.counts].every(([key, count]) => count === (counts.get(key) ?? 0))
}

/** Where the letters of one text stand in another one. */
class Beside {
  private readonly counts: Int32Array
  private readonly places: number[] = []

  constructor(counts: Int32Array, others: Int32Array) {
    this.counts = counts
    for (let at = 0; at + 1 < others.length; at++) if ((others[at + 1] ?? 0) > (others[at] ?? 0)) this.places.push(at)
  }

  /** The place of the letter at `at` in the other text, if that one shares it. */
  of(at: number): number | undefined {
    const count = this.counts[at] ?? 0
    return (this.counts[at + 1] ?? 0) > count ? this.places[count] : undefined
  }
}

/** The paths of reports. */
class Reports {
  private readonly paths: ReadonlySet<string>

  constructor(diagnostics: readonly Diagnostic[]) {
    this.paths = new Set(diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
  }

  /** Whether a report is at the name, or at the field that holds its value. */
  covers({ path }: TreeName): boolean {
    return ['', '/target', '/name'].some((field) => this.paths.has(path + field))
  }
}

/** Whether one of the names `one` and `other` is the start of the other one, as where a letter behind it joins it. */
function isGrown(one: NameNode, other: NameNode): boolean {
  const [value, changed] = [shownOf(one), shownOf(other)]
  return one.type === other.type && (value.startsWith(changed) || changed.startsWith(value))
}

/**
 * Whether the source can lack a name of `tree` without a report. A name that is not where it stands in the tree can be
 * another one of the source, but not one that a value of the tree gives.
 */
function canLack(tree: SpelledTree, back: Spelled<Name>, reports: Reports): boolean {
  const shared = new SharedLetters(tree.letters, back.letters)
  const inSource = new Beside(shared.left, shared.right)
  const found = new Map(back.names.map(({ node, at }) => [at, node]))
  const claimed = new Set<number>()
  const missing = tree.names.filter((name) => {
    const place = inSource.of(name.at)
    const other = place === undefined ? undefined : found.get(place)
    if (place !== undefined && other !== undefined && isGrown(name.node, other)) claimed.add(place)
    return (other === undefined || keyOf(other) !== keyOf(name.node)) && !reports.covers(name)
  })
  if (missing.length === 0) return false
  const others = new Map<string, number>()
  for (const { node } of unclaimed(tree, back, new Beside(shared.right, shared.left), claimed)) {
    others.set(keyOf(node), (others.get(keyOf(node)) ?? 0) + 1)
  }
  return missing.some(({ node }) => {
    const count = others.get(keyOf(node)) ?? 0
    others.set(keyOf(node), count - 1)
    return count <= 0
  })
}

/**
 * The names of the source that are not at the places `claimed`, and that no value of `tree` gives. One without a place in the
 * tree can come from a copied source that a continuation row moved, so it is none of them.
 */
function unclaimed({ givers }: SpelledTree, back: Spelled<Name>, inTree: Beside, claimed: ReadonlySet<number>): Name[] {
  let next = 0
  return back.names.filter(({ at }) => {
    const place = inTree.of(at)
    if (claimed.has(at) || place === undefined) return false
    // The places of shared letters ascend.
    while ((givers[next]?.[1] ?? Infinity) <= place) next++
    return (givers[next]?.[0] ?? Infinity) > place
  })
}

const BASE = 26

/** The number `value` in `width` letters. */
function lettersOf(value: number, width: number): string {
  let out = ''
  for (let rest = value; out.length < width; rest = Math.floor(rest / BASE)) out = String.fromCharCode(0x61 + rest % BASE) + out
  return out
}

/** Letters that `source` lacks. */
function unusedLetters(source: string): string {
  let width = 1
  while (BASE ** width <= source.length) width++
  const used = new Set<string>()
  const text = source.toLowerCase()
  for (let at = 0; at + width <= text.length; at++) used.add(text.slice(at, at + width))
  for (let value = 0; ; value++) if (!used.has(lettersOf(value, width))) return lettersOf(value, width)
}

/** The start of each name of a tree in a copy of it, which tells the names apart. */
class Starts {
  private readonly letters: string
  private readonly width: number

  constructor(source: string, count: number) {
    this.letters = unusedLetters(source)
    this.width = count.toString(BASE).length
  }

  of(index: number): string {
    return this.letters + lettersOf(index, this.width)
  }

  /** The letters of `source` without the starts, and the places of the name behind each start there. */
  placesIn(source: string): { letters: string, places: ReadonlyMap<string, number[]> } {
    const places = new Map<string, number[]>()
    let cut = 0
    const pattern = new RegExp(`${this.letters}[a-z]{${this.width}}`, 'gu')
    const letters = source.replaceAll(NOT_KEPT, '').replaceAll(pattern, (start, at: number) => {
      // The sign of the name stands in front of the start.
      const place = at - cut - 1
      cut += start.length
      const known = places.get(start)
      if (known === undefined) places.set(start, [place])
      else known.push(place)
      return ''
    })
    return { letters, places }
  }
}

function withValue(node: Node | null, start: string): void {
  if (node?.type === 'mention') node.target = start + node.target
  else if (node?.type === 'tag') node.name = start + node.name
}

/** A name that the source gives back as text, or with another value. */
interface Lost {
  name: TreeName
  isChanged: boolean
}

/** A source with its reports. */
interface Output {
  output: { source: string, diagnostics: readonly Diagnostic[] }
  /** What the source reads as. */
  read?: DocumentNode
  stats: { leftOut?: ReadonlySet<string> }
}

/** Writes a copy of the tree. */
type Rewrite = (document: DocumentNode) => { output: { source: string } }

/** Whether the node at `path` stands in one of the nodes at `above`. */
function isBelow(path: string, above: ReadonlySet<string>): boolean {
  if (above.size === 0) return false
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) if (above.has(path.slice(0, end))) return true
  return false
}

/**
 * The names of `tree` that its source lacks without a report. A copy of the tree with names that differ tells where each
 * name stands in the source, if the two sources have the same letters but for the names. A name without such a place is lost,
 * unless it stands in a reference at `authored`, whose source the sidecar holds.
 */
function lostOf(document: DocumentNode, tree: SpelledTree, back: Spelled<Name>, reports: Reports, write: Rewrite,
  authored: ReadonlySet<string>): Lost[] {
  const known = new Set(back.names.map(({ node }) => keyOf(node)))
  const found = new Map(back.names.map(({ node, at }) => [at, node]))
  const starts = new Starts(back.letters + tree.letters, tree.names.length)
  const copy = copySlotTree(document)
  tree.names.forEach(({ path }, index) => { withValue(nodeAt(copy, path), starts.of(index)) })
  const { output } = write(copy)
  const { letters, places } = starts.placesIn(output.source)
  const isSame = letters === back.letters
  const kept: TreeName[] = []
  const lost: Lost[] = []
  tree.names.forEach((name, index) => {
    const at = isSame ? places.get(starts.of(index)) : undefined
    const others = (at ?? []).flatMap((place) => found.get(place) ?? [])
    const isKept = at === undefined && (!isSame || isBelow(name.path, authored)) ? known.has(keyOf(name.node))
      : others.some((other) => keyOf(other) === keyOf(name.node))
    if (isKept && reports.covers(name)) kept.push(name)
    if (!isKept && !reports.covers(name)) lost.push({ name, isChanged: others.some((other) => other.type === name.node.type) })
  })
  // A node can stand in the tree more than once. A report at one of its places stands for the loss at another one.
  const counts = new Map<Node, number>()
  for (const { node } of kept) counts.set(node, (counts.get(node) ?? 0) + 1)
  return lost.filter(({ name: { node } }) => {
    const count = counts.get(node) ?? 0
    if (count > 0) counts.set(node, count - 1)
    return count === 0
  })
}

/**
 * The mentions and tags of `document` that `source`, which reads as `read`, lacks without a report, by their paths: with the
 * field that changed, or null for the whole node. Without a report the source gives all of the tree. The sidecar holds the
 * source of the references at `authored`.
 */
export function unreportedNames(document: DocumentNode, { output, read, stats: { leftOut = new Set() } }: Output, write: Rewrite,
  authored: ReadonlySet<string>): ReadonlyMap<string, string | null> {
  const { source, diagnostics } = output
  if (diagnostics.length === 0) return new Map()
  const root = read ?? buildSource(source, true).document
  if (leftOut.size === 0 && !diagnostics.some(holdsFallback) && countsAgree(document, root, diagnostics)) return new Map()
  const fallbacks = diagnostics.flatMap((entry) => entry.path !== undefined && holdsFallback(entry) ? [entry.path] : [])
  // Of the reported nodes only a comment is left out with no text in its place.
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
  for (const title of lostTitles(document, diagnostics)) lost.add(title)
  const tree = spelledBy(document, new Set([...leftOut, ...fallbacks]), lost)
  if (tree.names.length === 0) return new Map()
  const back = namesIn(source, root)
  const reports = new Reports(diagnostics)
  if (holdsAll(tree, back) || !canLack(tree, back, reports)) return new Map()
  return new Map(lostOf(document, tree, back, reports, write, authored).map(({ name, isChanged }) =>
    [name.path, isChanged ? name.node.type === 'tag' ? 'name' : 'target' : null]))
}
