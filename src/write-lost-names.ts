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

/** The names of the source that are not at the places `claimed`, and that no value of `tree` gives. */
function unclaimed({ givers }: SpelledTree, back: Spelled<Name>, inTree: Beside, claimed: ReadonlySet<number>): Name[] {
  let next = 0
  return back.names.filter(({ at }) => {
    const place = inTree.of(at)
    if (claimed.has(at)) return false
    if (place === undefined) return true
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

  /** `text` without the starts. */
  without(text: string): string {
    return text.replaceAll(new RegExp(`${this.letters}[a-z]{${this.width}}`, 'gu'), '')
  }

  /** The length of a start. */
  get size(): number {
    return this.letters.length + this.width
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

/** A source with its reports, and what it reads as where that is known. */
interface Output {
  output: { source: string, diagnostics: readonly Diagnostic[] }
  read?: DocumentNode
}

/** Writes a copy of the tree. */
type Rewrite = (document: DocumentNode) => Output

/** What can depend on a name: the escapes, and what a table pads its cells and its separator row with. */
const LOOSE = /[\\ -]+/gu

/**
 * The names of `tree` that its source lacks without a report. A copy of the tree with names that differ tells them, where
 * its source is the same but for the names. Else only a name that no name of the source equals is known to be lost.
 */
function lostOf(document: DocumentNode, tree: SpelledTree, back: Spelled<Name>, { source, diagnostics }: Output['output'],
  write: Rewrite): Lost[] {
  const known = new Set(back.names.map(({ node }) => keyOf(node)))
  const reports = new Reports(diagnostics)
  const starts = new Starts(source + tree.letters, tree.names.length)
  const copy = copySlotTree(document)
  tree.names.forEach(({ path }, index) => { withValue(nodeAt(copy, path), starts.of(index)) })
  const { output, read } = write(copy)
  if (starts.without(output.source).replaceAll(LOOSE, '') !== source.replaceAll(LOOSE, '')) {
    return tree.names.flatMap((name) => known.has(keyOf(name.node)) || reports.covers(name) ? [] : [{ name, isChanged: false }])
  }
  const names = namesIn(output.source, read ?? buildSource(output.source, true).document).names
  const found = new Map(names.map(({ node }) => [node.type + shownOf(node).slice(0, starts.size), shownOf(node).slice(starts.size)]))
  const kept: TreeName[] = []
  const lost: Lost[] = []
  tree.names.forEach((name, index) => {
    const value = found.get(name.node.type + starts.of(index))
    const isKept = value === shownOf(name.node) && known.has(keyOf(name.node))
    if (isKept && reports.covers(name)) kept.push(name)
    if (!isKept && !reports.covers(name)) lost.push({ name, isChanged: value !== undefined && value !== shownOf(name.node) })
  })
  // A report at a kept name stands for a lost one: of the same node, or of an equal one that has the report in the copy.
  const own = new Reports(output.diagnostics)
  const left = withoutPairs(lost, kept, ({ node }) => node)
  const nodes = new Set(lost.map(({ name }) => name.node))
  const misplaced = kept.filter((name) => !own.covers(name) && !nodes.has(name.node))
  return withoutPairs(left, misplaced, ({ node }) => keyOf(node), (name) => own.covers(name))
}

/** The `lost` names without one for each of the `kept` names that has the same key, where it can pair. */
function withoutPairs(lost: readonly Lost[], kept: readonly TreeName[], keyFor: (name: TreeName) => unknown,
  canPair: (name: TreeName) => boolean = () => true): Lost[] {
  const counts = new Map<unknown, number>()
  for (const name of kept) counts.set(keyFor(name), (counts.get(keyFor(name)) ?? 0) + 1)
  return lost.filter(({ name }) => {
    const count = canPair(name) ? counts.get(keyFor(name)) ?? 0 : 0
    if (count > 0) counts.set(keyFor(name), count - 1)
    return count === 0
  })
}

/**
 * The mentions and tags of `document` that `source`, which reads as `read`, lacks without a report, by their paths: with the
 * field that changed, or null for the whole node. Without a report the source gives all of the tree.
 */
export function unreportedNames(document: DocumentNode, { source, diagnostics }: Output['output'],
  write: Rewrite, leftOut: ReadonlySet<string> = new Set(), read?: DocumentNode): ReadonlyMap<string, string | null> {
  if (diagnostics.length === 0) return new Map()
  const fallbacks = diagnostics.flatMap((entry) => entry.path !== undefined && holdsFallback(entry) ? [entry.path] : [])
  // Of the reported nodes only a comment is left out with no text in its place.
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
  for (const title of lostTitles(document, diagnostics)) lost.add(title)
  const tree = spelledBy(document, new Set([...leftOut, ...fallbacks]), lost)
  if (tree.names.length === 0) return new Map()
  const back = namesIn(source, read ?? buildSource(source, true).document)
  if (holdsAll(tree, back) || !canLack(tree, back, new Reports(diagnostics))) return new Map()
  return new Map(lostOf(document, tree, back, { source, diagnostics }, write).map(({ name, isChanged }) =>
    [name.path, isChanged ? name.node.type === 'tag' ? 'name' : 'target' : null]))
}
