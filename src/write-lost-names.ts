// C2-W-117: beside another loss a mention or a tag can read back as text, or as another name, without a report. What the
// writer spells for a tree is laid beside its source, so a name that a copied citation gives is none of the tree.
import { buildSource } from './ast-blocks.ts'
import {
  type DocumentNode, forEachSlot, isQualifiedExtension, type MentionNode, type Node, SOURCE_ORDER, type TagNode,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { shownOf } from './write-live-constructs.ts'
import { partsBefore, partsBehind } from './write-live-nodes.ts'
import { SharedLetters } from './write-live-order.ts'
import { lostTitles } from './write-lost-titles.ts'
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

/** Types whose value stays closed, so no name in it reads back. */
const CLOSED: ReadonlySet<string> = new Set([
  'mention', 'tag', 'comment', 'critic_comment', 'code', 'code_block', 'math', 'raw_inline', 'raw_block', 'include',
])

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
  const add = ({ type }: Node, spelled: readonly string[]): void => {
    if (isLost) return
    const start = length
    for (const value of spelled) {
      const part = value.replaceAll(NOT_KEPT, '')
      parts.push(part)
      length += part.length
    }
    if (length > start && !CLOSED.has(type)) givers.push([start, length])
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

/** Things by their keys, each of which can be taken once. */
class Spare<Key, Item> {
  private readonly items = new Map<Key, Item[]>()

  add(key: Key, item: Item): void {
    const known = this.items.get(key)
    if (known === undefined) this.items.set(key, [item])
    else known.push(item)
  }

  take(key: Key): Item | undefined {
    return this.items.get(key)?.pop()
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

/** Whether one of the names `one` and `other` is the start of the other one. */
function isGrown(one: NameNode, other: NameNode): boolean {
  const [value, changed] = [shownOf(one), shownOf(other)]
  return one.type === other.type && (value.startsWith(changed) || changed.startsWith(value))
}

/** A name that the source does not hold where it stands, and the name of the source that is there with another value. */
interface Missing {
  name: TreeName
  isPlaced: boolean
  isChanged: boolean
}

/** Tells which names of a tree its source lacks. */
class LostNames {
  private readonly tree: SpelledTree
  private readonly reports: Reports
  private readonly missing: readonly Missing[]
  private readonly inSource: Beside
  private readonly back: ReadonlyMap<number, NameNode>
  /** The places of the source whose names stand for one of the tree. */
  private readonly claimed = new Set<number>()
  /** The other names of the source that no value of the tree gives. */
  private readonly extra = new Spare<string, NameNode>()
  /** The kept names with a report, which belongs to an equal one: by the node, which can stand twice, and by the name. */
  private readonly keptNodes = new Spare<Node, TreeName>()
  private readonly keptNames = new Spare<string, TreeName>()

  constructor(tree: SpelledTree, back: Spelled<Name>, reports: Reports) {
    this.tree = tree
    this.reports = reports
    const shared = new SharedLetters(tree.letters, back.letters)
    this.inSource = new Beside(shared.left, shared.right)
    this.back = new Map(back.names.map(({ node, at }) => [at, node]))
    this.missing = tree.names.flatMap((name) => this.lookUp(name))
    this.addExtra(back.names, new Beside(shared.right, shared.left))
  }

  /** The paths of those without a report, each with the field that has another value, or null where it is no name. */
  find(): Map<string, string | null> {
    return new Map(this.missing.flatMap((each): [string, string | null][] => {
      const { name, isChanged } = each
      const lost = this.lostFor(each)
      if (lost === undefined) return []
      return [[lost.path, lost !== name || !isChanged ? null : name.node.type === 'tag' ? 'name' : 'target']]
    }))
  }

  private lookUp(name: TreeName): Missing[] {
    const { node, at } = name
    const place = this.inSource.of(at)
    const found = place === undefined ? undefined : this.back.get(place)
    const isChanged = found !== undefined && isGrown(node, found)
    if (place !== undefined && isChanged) this.claimed.add(place)
    if (!isChanged || keyOf(found) !== keyOf(node)) return [{ name, isPlaced: place !== undefined, isChanged }]
    if (this.reports.covers(name)) {
      this.keptNodes.add(node, name)
      this.keptNames.add(keyOf(node), name)
    }
    return []
  }

  private addExtra(names: readonly Name[], inTree: Beside): void {
    const { givers } = this.tree
    let next = 0
    for (const { node, at } of names) {
      const place = inTree.of(at)
      if (this.claimed.has(at)) continue
      // The places of shared letters ascend.
      while (place !== undefined && (givers[next]?.[1] ?? Infinity) <= place) next++
      const isGiven = place !== undefined && (givers[next]?.[0] ?? Infinity) <= place
      if (!isGiven) this.extra.add(keyOf(node), node)
    }
  }

  /** The name that is lost where `name` is missing and no report stands for it. */
  private lostFor({ name, isPlaced }: Missing): TreeName | undefined {
    const key = keyOf(name.node)
    if (this.reports.covers(name) || this.keptNodes.take(name.node) !== undefined) return undefined
    if (this.extra.take(key) !== undefined) return undefined
    if (isPlaced) return name
    return this.keptNames.take(key) === undefined ? name : undefined
  }
}

/**
 * The mentions and tags of `document` that `source`, which reads as `read`, lacks without a report, by their paths: with the
 * field that changed, or null for the whole node. Without a report the source gives all of the tree.
 */
export function unreportedNames(document: DocumentNode, source: string, diagnostics: readonly Diagnostic[],
  leftOut: ReadonlySet<string> = new Set(), read?: DocumentNode): ReadonlyMap<string, string | null> {
  if (diagnostics.length === 0) return new Map()
  const fallbacks = diagnostics.flatMap((entry) => entry.path !== undefined && holdsFallback(entry) ? [entry.path] : [])
  // Of the reported nodes only a comment is left out with no text in its place.
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
  for (const title of lostTitles(document, diagnostics)) lost.add(title)
  const tree = spelledBy(document, new Set([...leftOut, ...fallbacks]), lost)
  if (tree.names.length === 0) return new Map()
  const back = namesIn(source, read ?? buildSource(source, true).document)
  return holdsAll(tree, back) ? new Map() : new LostNames(tree, back, new Reports(diagnostics)).find()
}
