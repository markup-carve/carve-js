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

/** All but letters and the marks of names. */
const NOT_KEPT = /[^\p{L}\p{N}@#]+/gu

function isName(node: Node): node is NameNode {
  return node.type === 'mention' || node.type === 'tag'
}

/** What the writer puts in front of the children of `node`. */
function spelledBefore(node: Node): string[] {
  if (node.type === 'mention') return [`@${node.target}`]
  if (node.type === 'tag') return [`#${node.name}`]
  if (node.type === 'smart_punctuation') return [node.source]
  if (node.type === 'block_extension') return [node.source?.name ?? '', node.source?.body ?? '']
  if (node.type === 'link_reference_definition') return [node.key, node.href, node.tooltip ?? '']
  if (node.type === 'abbreviation_def') return [node.key, node.expansion]
  if (node.type === 'citation_definition') return [node.key]
  return partsBefore(node)
}

/** Whether the writer writes the slot `step` of `node`, which it writes the fallback of where it is `isLeftOut`. */
function writesSlot(node: Node, step: string, isLeftOut: boolean): boolean {
  if (!isLeftOut) return writesSlotOf(node, step)
  return step === ('fallback' in node && node.fallback !== undefined ? 'fallback' : 'children')
}

/**
 * What the writer spells for `root`, in the order of the source. The extensions at `leftOut` give way to their fallback, and
 * a comment that is `lost` spells nothing.
 */
function spelledBy(root: DocumentNode, leftOut: ReadonlySet<string>, lost: (path: string) => boolean): Spelled<TreeName> {
  const parts: string[] = []
  const names: TreeName[] = []
  const steps: (string | number)[] = ['']
  let length = 0
  const add = (spelled: readonly string[]): void => {
    for (const value of spelled) {
      const part = value.replaceAll(NOT_KEPT, '')
      parts.push(part)
      length += part.length
    }
  }
  const visit = (node: Node): void => {
    const isLeftOut = leftOut.size > 0 && isQualifiedExtension(node) && leftOut.has(steps.join('/'))
    if (isName(node)) names.push({ node, path: steps.join('/'), at: length })
    if (!isLeftOut && !(node.type === 'comment' && lost(steps.join('/')))) add(spelledBefore(node))
    if (node.type === 'text') return
    forEachSlot(node, (nodes, step, single) => {
      if (nodes.length === 0 || !writesSlot(node, step, isLeftOut)) return
      steps.push(step)
      nodes.forEach((child, at) => {
        if (!single) steps.push(at)
        visit(child)
        if (!single) steps.pop()
      })
      steps.pop()
    }, SOURCE_ORDER, root.extensions)
    if (!isLeftOut) add(partsBehind(node))
  }
  visit(root)
  return { letters: parts.join(''), names }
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
function holdsAll(tree: Spelled<TreeName>, back: Spelled<Name>): boolean {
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

/** Counts of things that can each be taken once. */
class Spare<Key> {
  private readonly counts = new Map<Key, number>()

  add(key: Key): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1)
  }

  take(key: Key): boolean {
    const count = this.counts.get(key) ?? 0
    if (count > 0) this.counts.set(key, count - 1)
    return count > 0
  }
}

/** The paths of reports, and those above a name that a report can cover. */
class Reports {
  private readonly paths: ReadonlySet<string>

  constructor(diagnostics: readonly Diagnostic[]) {
    this.paths = new Set(diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
  }

  has(path: string): boolean {
    return this.paths.has(path)
  }

  /** Whether a report is at the name, or at the field that holds its value. */
  covers({ path }: TreeName): boolean {
    return ['', '/target', '/name'].some((field) => this.paths.has(path + field))
  }

  /** Whether a report is at a node or a field around the name, which can be lost with it. */
  isAround({ path }: TreeName): boolean {
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      if (this.paths.has(path.slice(0, end))) return true
    }
    return false
  }
}

/** A name that the source does not hold at the `place` where it stands, if that is known. */
interface Missing {
  name: TreeName
  place: number | undefined
}

/** Tells which names of a tree its source lacks. */
class LostNames {
  private readonly tree: Spelled<TreeName>
  private readonly reports: Reports
  private readonly inSource: Beside
  private readonly back: ReadonlyMap<number, NameNode>
  /** The names of the source that stand beside nothing of the tree. */
  private readonly extra = new Spare<string>()
  /** The kept names with a report, which belongs to an equal one: by the node, which can stand twice, and by the name. */
  private readonly keptNodes = new Spare<Node>()
  private readonly keptNames = new Spare<string>()

  constructor(tree: Spelled<TreeName>, back: Spelled<Name>, reports: Reports) {
    this.tree = tree
    this.reports = reports
    const shared = new SharedLetters(tree.letters, back.letters)
    this.inSource = new Beside(shared.left, shared.right)
    this.back = new Map(back.names.map(({ node, at }) => [at, node]))
    const inTree = new Beside(shared.right, shared.left)
    for (const { node, at } of back.names) if (inTree.of(at) === undefined) this.extra.add(keyOf(node))
  }

  /** The paths of those without a report, each with the field that has another value, or null where it is no name. */
  find(): Map<string, string | null> {
    const missing = this.tree.names.flatMap((name) => this.missing(name))
    return new Map(missing.flatMap((each) => this.isReported(each) ? [] : [[each.name.path, this.changedField(each)]]))
  }

  private missing(name: TreeName): Missing[] {
    const { node, at } = name
    const place = this.inSource.of(at)
    const found = place === undefined ? undefined : this.back.get(place)
    if (found === undefined || keyOf(found) !== keyOf(node)) return [{ name, place }]
    const isCovered = this.reports.covers(name)
    if (isCovered) this.keptNodes.add(node)
    if (isCovered || this.reports.isAround(name)) this.keptNames.add(keyOf(node))
    return []
  }

  /** Whether a report stands for the name. One without a place can still be one of the equal ones that the source holds. */
  private isReported({ name, place }: Missing): boolean {
    const key = keyOf(name.node)
    return this.reports.covers(name) || this.keptNodes.take(name.node) ||
      (place === undefined && (this.extra.take(key) || this.keptNames.take(key)))
  }

  private changedField({ name: { node }, place }: Missing): string | null {
    if (place === undefined || this.back.get(place)?.type !== node.type) return null
    return node.type === 'tag' ? 'name' : 'target'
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
  const reports = new Reports(diagnostics)
  const tree = spelledBy(document, new Set([...leftOut, ...fallbacks]), (path) => reports.has(path))
  if (tree.names.length === 0) return new Map()
  const back = namesIn(source, read ?? buildSource(source, true).document)
  return holdsAll(tree, back) ? new Map() : new LostNames(tree, back, reports).find()
}
