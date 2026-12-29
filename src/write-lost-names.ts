// C2-W-117: beside another loss a mention or a tag can read back as text, or as another name, without a report. The names of
// a tree are compared with those of the parse of its source. A name that a copied citation gives is none of the tree.
import { buildSource } from './ast-blocks.ts'
import {
  type DocumentNode, forEachSlot, isQualifiedExtension, type MentionNode, type Node, SOURCE_ORDER, type TagNode,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { ByteCursor } from './positions.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { NamePlaces } from './write-copied-ranges.ts'
import { formKindOf, leftOutOf } from './write-live-copied.ts'
import { shownOf } from './write-live-constructs.ts'
import { copyOccurrences } from './write-writable.ts'

/** The first character of a mention or a tag. */
const NAME_START = /[@#]/u

type NameNode = MentionNode | TagNode

/** A mention or a tag of a tree. */
interface Name {
  node: NameNode
  path: string
  /** The node of the supplied tree, which can stand there more than once. */
  origin: NameNode
}

/** What a tree holds of names, and of sources and texts that can give more of them. */
interface Names {
  found: Name[]
  /** The nodes with a report that stands for all of them. */
  reported: Set<Node>
  /** Whether another value than that of a name holds the first character of one. */
  canGive: boolean
}

function isName(node: Node): node is NameNode {
  return node.type === 'mention' || node.type === 'tag'
}

/** Whether a name can start in a value that `node` writes itself. */
function givesNames(node: Node): boolean {
  if (node.type === 'text' || node.type === 'citation_group') return NAME_START.test(shownOf(node))
  return isQualifiedExtension(node) && node.source !== undefined && NAME_START.test(node.source.body)
}

/** Whether the writer writes the slot `step` of `node`, which it writes the fallback of where it is `isLeftOut`. */
function writesSlot(node: Node, step: string, isLeftOut: boolean): boolean {
  if (!isLeftOut) return writesSlotOf(node, step)
  return step === ('fallback' in node && node.fallback !== undefined ? 'fallback' : 'children')
}

/** The names that the writer writes below `root`, in the order of the source. */
function namesOf(root: DocumentNode, reports: ReadonlySet<string>, leftOut: ReadonlySet<Node>): Names {
  const names: Names = { found: [], reported: new Set(), canGive: false }
  const steps: (string | number)[] = ['']
  const visit = (node: Node): void => {
    if (isName(node)) names.found.push({ node, path: steps.join('/'), origin: node })
    else names.canGive ||= givesNames(node)
    if (node.type === 'text') return
    if (isQualifiedExtension(node) && reports.has(steps.join('/'))) names.reported.add(node)
    forEachSlot(node, (nodes, step, single) => {
      if (nodes.length === 0 || !writesSlot(node, step, leftOut.has(node))) return
      steps.push(step)
      nodes.forEach((child, at) => {
        if (!single) steps.push(at)
        visit(child)
        if (!single) steps.pop()
      })
      steps.pop()
    }, SOURCE_ORDER, root.extensions)
  }
  visit(root)
  return names
}

/** The names in the parse of a source. */
function readNames(root: DocumentNode): NameNode[] {
  const found: NameNode[] = []
  const visit = (node: Node): void => {
    if (isName(node)) found.push(node)
    else if (node.type !== 'text') {
      forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(visit) }, SOURCE_ORDER, root.extensions)
    }
  }
  visit(root)
  return found
}

function keyOf(node: NameNode): string {
  return `${node.type} ${shownOf(node)}`
}

/** Whether `read` holds each of `names` as often as the tree does. */
function holdsAll(names: readonly Name[], read: readonly NameNode[]): boolean {
  const counts = new Map<string, number>()
  for (const node of read) counts.set(keyOf(node), (counts.get(keyOf(node)) ?? 0) + 1)
  return names.every(({ node }) => {
    const left = (counts.get(keyOf(node)) ?? 0) - 1
    counts.set(keyOf(node), left)
    return left >= 0
  })
}

/** The names of a source by where they start, without those that a copied source or a text gives. */
class OwnNames {
  private readonly byStart = new Map<number, NameNode>()
  private readonly places: NamePlaces

  constructor(places: NamePlaces, read: readonly NameNode[], source: string) {
    this.places = places
    const cursor = new ByteCursor(source)
    for (const node of read) {
      const start = cursor.stringOffset(node.pos?.startOffset ?? 0)
      if (!places.isGiven(start)) this.byStart.set(start, node)
    }
  }

  /** Takes the name of the source that stands in the place of `node`, if `isSame` takes it for that one. */
  take(node: NameNode, isSame: (read: NameNode) => boolean): boolean {
    const start = this.places.startOf(node)
    const read = start === undefined ? undefined : this.byStart.get(start)
    if (start === undefined || read === undefined || !isSame(read)) return false
    return this.byStart.delete(start)
  }

  /** How many are left of each name, without those in the place of one of the tree. */
  left(): Map<string, number> {
    const counts = new Map<string, number>()
    for (const [start, node] of this.byStart) {
      if (!this.places.isTaken(start)) counts.set(keyOf(node), (counts.get(keyOf(node)) ?? 0) + 1)
    }
    return counts
  }
}

/** Whether a report is at the name, or at the field that holds its value. */
function isCovered({ path }: Name, reports: ReadonlySet<string>): boolean {
  return ['', '/target', '/name'].some((field) => reports.has(path + field))
}

/** The names that `own` lacks, each with the field that has another value there, or null where no name stands in its place. */
function lostOf(names: readonly Name[], own: OwnNames, reports: ReadonlySet<string>): Map<string, string | null> {
  // The report of a node that stands more than once is at one of its places, and not always at the lost one.
  const spare = new Map<NameNode, number>()
  const missing = names.filter((name) => {
    const { node, origin } = name
    const isKept = own.take(node, (read) => keyOf(read) === keyOf(node))
    if (isKept && isCovered(name, reports)) spare.set(origin, (spare.get(origin) ?? 0) + 1)
    return !isKept
  })
  // A place that is not found is no loss while the source holds one more. A name with a report is the lost one of two.
  const left = own.left()
  const open = missing.filter((name) => !isCovered(name, reports)).filter(({ node, origin }) => {
    const reported = spare.get(origin) ?? 0
    if (origin !== node && reported > 0) {
      spare.set(origin, reported - 1)
      return false
    }
    const count = left.get(keyOf(node)) ?? 0
    left.set(keyOf(node), count - 1)
    return count <= 0
  })
  return new Map(open.map(({ node, path }) => {
    const isChanged = own.take(node, (read) => read.type === node.type)
    return [path, isChanged ? node.type === 'tag' ? 'name' : 'target' : null]
  }))
}

/**
 * The mentions and tags of `document` that `source`, which reads as `read`, lacks without a report, by their paths: with the
 * field that changed, or null for the whole node. Without a report the source gives all of the tree.
 */
export function unreportedNames(document: DocumentNode, source: string, diagnostics: readonly Diagnostic[],
  leftOut: ReadonlySet<string> | undefined, read?: DocumentNode): ReadonlyMap<string, string | null> {
  if (diagnostics.length === 0) return new Map()
  const reports = new Set(diagnostics.flatMap(({ path }) => path === undefined ? [] : [path]))
  let tree = document
  let fallbacks = leftOutOf(tree, leftOut)
  let names = namesOf(tree, reports, fallbacks)
  if (names.found.length === 0) return new Map()
  const back = readNames(read ?? buildSource(source, true).document)
  if (!names.canGive && holdsAll(names.found, back)) return new Map()
  if (new Set(names.found.map(({ node }) => node)).size < names.found.length) {
    // A node that stands twice has no place of its own.
    tree = copyOccurrences(document)
    fallbacks = leftOutOf(tree, leftOut)
    const { found: supplied } = names
    names = namesOf(tree, reports, fallbacks)
    names.found = names.found.map((name, at) => ({ ...name, origin: supplied[at]?.origin ?? name.node }))
  }
  const { found, reported } = names
  const places = new NamePlaces(tree, source, formKindOf(fallbacks, (node) => reported.has(node)))
  return lostOf(found, new OwnNames(places, back, source), reports)
}
