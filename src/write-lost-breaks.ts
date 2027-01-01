// C2-W-117: a soft break at an edge of a block or behind another line break has no source: it is the line end of the
// block or a blank line. The comparison with the parse can stop in front of it, so it is reported by its place.
// So is a node of a heading that loses a line end.
import {
  captionOf, childNodes, type DocumentNode, forEachSlot, isBlockParent, isBreak, isInlineParent, type Node, nodeAt,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { isBlank as leavesLinesEmpty } from './write-blank-content.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'
import { type LostLineEnd, lostLineEnds } from './write-lost-line-ends.ts'

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])
const LISTS: ReadonlySet<Node['type']> = new Set(['document', 'list', 'definition_list'])

/** Whether the leaves in `node` are written also where `node` is lost. */
const holdsLeaves = (node: Node): boolean => LISTS.has(node.type) || isBlockParent(node)

/** Whether `node` writes nothing beside a line end: a blank text (C2-W-151), or a ruby without pairs. */
const isBlank = (node: Node): boolean =>
  node.type === 'text' ? /^[ \t]*$/u.test(node.value) : node.type === 'ruby' && node.pairs.length === 0

/** Whether `block` is a leaf that writes no text. */
const isBlankLeaf = (block: Node): boolean => LEAVES.has(block.type) && captionOf(block) === undefined &&
  childNodes(block).every((node) => isBlank(node) || isEmptyLeaf([node]))

/** The soft breaks of a leaf that have no source, by their indexes. */
interface LostBreaks {
  /** The number of soft breaks and blank nodes in front of the content. One report stands for all of them. */
  readonly lead: number
  /** Those behind another line break. */
  readonly behind: readonly number[]
  /** Those at the end, where the leaf ends its text there. One report stands for all of them. */
  readonly tail: readonly number[]
}

/** The lost breaks of a leaf of `nodes`, or null where it has no content. */
function lostBreaks(nodes: readonly Node[], endsText: boolean): LostBreaks | null {
  const isContent = (node: Node): boolean => node.type !== 'soft_break' && !isBlank(node)
  const lead = nodes.findIndex(isContent)
  if (lead < 0) return null
  const end = nodes.reduce((last, node, at) => isContent(node) ? at : last, lead)
  const behind: number[] = []
  const tail: number[] = []
  let isEmptyLine = false
  for (let at = lead; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined || isBlank(node)) continue
    if (node.type === 'soft_break') {
      if (endsText && at > end) tail.push(at)
      else if (isEmptyLine) behind.push(at)
    }
    isEmptyLine = isBreak(node)
  }
  return { lead, behind, tail }
}

/** The breaks of `nodes` in front of `lead`, where none of what stands there `isNamed`. */
function unnamedLead(nodes: readonly Node[], lead: number, isNamed: (at: number) => boolean): number[] {
  const front = nodes.slice(0, lead)
  return front.some((_, at) => isNamed(at)) ? [] : front.flatMap(({ type }, at) => type === 'soft_break' ? [at] : [])
}

/** The path of the node that `path` names, or a field of. A soft break has no slots. */
const nodePath = (path: string): string => path.replace(/\/(?:attrs|lang|dir|data|metadata)(?:\/.*)?$/u, '')

/** A node on the way down from the document. */
interface Step {
  readonly node: Node
  readonly above: Step | null
  readonly step: string
  /** The outermost caption around the node. All blocks in it are written as one text. */
  readonly caption: Node | null
  /** Whether no other block of that caption is written behind the node. */
  readonly isLast: boolean
}

function pathOf(place: Step): string {
  const steps: string[] = []
  for (let at = place; at.above !== null; at = at.above) steps.push(at.step)
  return steps.reverse().map((step) => `/${step}`).join('')
}

/** The index of the last of `blocks` that writes text. */
function lastWritten(blocks: readonly Node[]): number {
  let last = blocks.length - 1
  for (let block = blocks[last]; block !== undefined && isBlankLeaf(block); block = blocks[last]) last--
  return last
}

/** The leaves of `document` that are written, also those in a lost block. */
function writtenLeaves(document: DocumentNode, isLost: (node: Node) => boolean): Step[] {
  const found: Step[] = []
  const pending: Step[] = [{ node: document, above: null, step: '', caption: null, isLast: true }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const above = place
    const { node } = above
    // A cell holds one line, so each break in it is compared as a space.
    if (node.type === 'table_cell' || (isLost(node) && !holdsLeaves(node) && !LEAVES.has(node.type))) continue
    if (LEAVES.has(node.type)) found.push(above)
    const caption = above.caption ?? (node.type === 'caption' ? node : null)
    const own = captionOf(node)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step) || (step === 'children' && isInlineParent(node))) return
      const last = caption === null ? 0 : lastWritten(children)
      children.forEach((child, at) => {
        const isLast = caption === null || (above.isLast && (child === own || (own === undefined && at >= last)))
        pending.push({ node: child, above, step: single ? step : `${step}/${at}`, caption, isLast })
      })
    }, undefined, document.extensions)
  }
  return found
}

/** What was reported: the paths, those with the paths of the nodes that hold a reported field, and the nodes that are lost as a whole. */
interface Reported {
  readonly own: ReadonlySet<string>
  readonly paths: ReadonlySet<string>
  readonly lost: ReadonlySet<Node>
}

function reportedIn(document: DocumentNode, diagnostics: readonly Diagnostic[]): Reported {
  const own = new Set<string>()
  const paths = new Set<string>()
  const lost = new Set<Node>()
  for (const { code, path } of diagnostics) {
    if (path === undefined) continue
    own.add(path)
    paths.add(path).add(nodePath(path))
    if (code !== 'structure-unspellable') continue
    const node = path === '' ? document : nodeAt(document, path)
    if (node !== null) lost.add(node)
  }
  return { own, paths, lost }
}

/** The paths of the soft breaks of `leaf` that no source gives back and that have no report. */
function unreportedIn(leaf: Step, { paths, lost }: Reported): string[] {
  const { node, caption } = leaf
  const children = childNodes(node)
  if (!children.some(({ type }) => type === 'soft_break') || isEmptyLeaf(children)) return []
  // A break between two blocks of a caption can end a line of its text. An image takes the caption below it.
  const breaks = lostBreaks(children, leaf.isLast && (caption === null || captionOf(node) === undefined))
  if (breaks === null) return []
  const { lead, behind, tail } = breaks
  if (lead + behind.length + tail.length === 0) return []
  const path = pathOf(leaf)
  const isNamed = (at: number): boolean => paths.has(`${path}/children/${at}`)
  // A lost caption, heading or term reads back with its sign as text, so a break behind the sign is kept. The report of a
  // lost paragraph stands for the breaks that open it.
  const isBehindSign = node.type !== 'paragraph' || lost.has(node) || (caption !== null && lost.has(caption))
  return [...isBehindSign ? [] : unnamedLead(children, lead, isNamed), ...behind, ...tail.some(isNamed) ? [] : tail]
    .filter((at) => !isNamed(at)).map((at) => `${path}/children/${at}`)
}

/**
 * The nodes of the heading `leaf`, by their paths, that lose a line end and have no report. That of a lost heading stands for
 * them. One that holds a CR alone loses it, and its marker reads back as text (C2-W-016, C2-W-124).
 */
function unreportedNodes({ node, ...place }: Step, { own, lost }: Reported): LostLineEnd[] {
  if (node.type !== 'heading' || lost.has(node)) return []
  const ends = lostLineEnds(node.children)
  if (ends.length === 0) return []
  const path = pathOf({ node, ...place })
  const nodes = ends.map(([end, field]): LostLineEnd => [`${path}/children${end}`, field])
    .filter(([end]) => !own.has(end) && !own.has(`${end}/value`))
  return leavesLinesEmpty(node.children, true) ? [[path, null], ...nodes] : nodes
}

/**
 * What no source gives back of the line ends of `document` and `diagnostics` does not name: the paths of the soft breaks, and
 * those of the nodes in headings, with the field.
 */
export function unreportedLineEnds(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, 'value' | null> {
  const reported = reportedIn(document, diagnostics)
  const leaves = writtenLeaves(document, (node) => reported.lost.has(node))
  const found = new Map<string, 'value' | null>()
  for (const leaf of leaves) {
    for (const path of unreportedIn(leaf, reported)) found.set(path, null)
    for (const [path, field] of unreportedNodes(leaf, reported)) found.set(path, field)
  }
  return found
}

/** Whether `node` is a break or an empty text. */
const isBreakOrEmpty = (node: Node | null): boolean => node !== null && (isBreak(node) || (node.type === 'text' && node.value === ''))

/** `diagnostics` without the fields of each break or empty text that is lost itself: its report covers them (C2-W-124). */
export function withoutFieldsOfLostBreaks(document: DocumentNode, diagnostics: Diagnostic[]): Diagnostic[] {
  const fields = diagnostics.filter(({ path = '' }) => nodePath(path) !== path)
  if (fields.length === 0) return diagnostics
  const lost = new Set(diagnostics.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
  const covered = new Set(fields.filter(({ path = '' }) =>
    lost.has(nodePath(path)) && isBreakOrEmpty(nodeAt(document, nodePath(path)))))
  return covered.size === 0 ? diagnostics : diagnostics.filter((entry) => !covered.has(entry))
}
