// C2-W-117: a soft break at an edge of a block or behind another line break has no source: it is the line end of the
// block or a blank line. The comparison with the parse can stop in front of it, so it is reported by its place.
import {
  captionOf, childNodes, type DocumentNode, forEachSlot, isBlockParent, isBreak, isInlineParent, type Node, nodeAt,
} from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])
const LISTS: ReadonlySet<Node['type']> = new Set(['document', 'list', 'definition_list'])

/** Whether the leaves in `node` are written also where `node` is lost. */
const holdsLeaves = (node: Node): boolean => LISTS.has(node.type) || isBlockParent(node)

/** Whether `node` is a text that writes nothing beside a line end (C2-W-151). */
const isBlankText = (node: Node): boolean => node.type === 'text' && /^[ \t]*$/u.test(node.value)

/** The soft breaks of a leaf that have no source, by their indexes. */
interface LostBreaks {
  /** The number of soft breaks and blank texts in front of the content. One report stands for all of them. */
  readonly lead: number
  /** Those behind another line break. */
  readonly behind: readonly number[]
  /** Those at the end, where the leaf ends its text there. One report stands for all of them. */
  readonly tail: readonly number[]
}

/** The lost breaks of a leaf of `nodes`, or null where it has no content. */
function lostBreaks(nodes: readonly Node[], endsText: boolean): LostBreaks | null {
  const isContent = (node: Node): boolean => node.type !== 'soft_break' && !isBlankText(node)
  const lead = nodes.findIndex(isContent)
  if (lead < 0) return null
  const end = nodes.reduce((last, node, at) => isContent(node) ? at : last, lead)
  const behind: number[] = []
  const tail: number[] = []
  let isEmptyLine = false
  for (let at = lead; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined || isBlankText(node)) continue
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

/** The leaves of `document` that are written, also those in a lost block. */
function writtenLeaves(document: DocumentNode, isLost: (node: Node) => boolean): Step[] {
  const found: Step[] = []
  const pending: Step[] = [{ node: document, above: null, step: '', caption: null, isLast: true }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const above = place
    const { node } = above
    // A cell holds one line, so each break in it is compared as a space.
    if (node.type === 'table_cell' || (isLost(node) && !holdsLeaves(node))) continue
    if (LEAVES.has(node.type)) found.push(above)
    const caption = above.caption ?? (node.type === 'caption' ? node : null)
    const own = captionOf(node)
    forEachSlot(node, (children, step, single) => {
      if (!writesSlotOf(node, step) || (step === 'children' && isInlineParent(node))) return
      children.forEach((child, at) => {
        const isLast = caption === null || (above.isLast && (child === own || (own === undefined && at === children.length - 1)))
        pending.push({ node: child, above, step: single ? step : `${step}/${at}`, caption, isLast })
      })
    }, undefined, document.extensions)
  }
  return found
}

/** The paths of the soft breaks of `document` that no source gives back and that `diagnostics` does not name. */
export function unreportedBreaks(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, null> {
  const reported = new Set<string>()
  const lostNodes = new Set<Node>()
  for (const { code, path } of diagnostics) {
    if (path === undefined) continue
    reported.add(path).add(nodePath(path))
    const node = code === 'structure-unspellable' ? path === '' ? document : nodeAt(document, path) : null
    if (node !== null) lostNodes.add(node)
  }
  const isLost = (node: Node): boolean => lostNodes.has(node)
  const found = new Map<string, null>()
  for (const leaf of writtenLeaves(document, isLost)) {
    const { node, caption } = leaf
    const children = childNodes(node)
    if (!children.some(({ type }) => type === 'soft_break') || isEmptyLeaf(children)) continue
    // A break between two blocks of a caption can end a line of its text. An image takes the caption below it.
    const breaks = lostBreaks(children, leaf.isLast && (caption === null || captionOf(node) === undefined))
    if (breaks === null || (breaks.lead === 0 && breaks.behind.length + breaks.tail.length === 0)) continue
    const { lead, behind, tail } = breaks
    const path = pathOf(leaf)
    const isNamed = (at: number): boolean => reported.has(`${path}/children/${at}`)
    // A lost caption, heading or term reads back with its sign as text, so a break behind the sign is kept.
    const isBehindSign = node.type !== 'paragraph' || (caption !== null && isLost(caption))
    const lost = [...isBehindSign ? [] : unnamedLead(children, lead, isNamed), ...behind, ...tail.some(isNamed) ? [] : tail]
    for (const at of lost) if (!isNamed(at)) found.set(`${path}/children/${at}`, null)
  }
  return found
}
