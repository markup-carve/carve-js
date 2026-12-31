// C2-H-022, C2-W-150: a heading takes its id and its text from the render, which expands the snippet uses in it.
import { type DocumentNode, forEachSlot, type HeadingNode, type Node } from '../src/ast.ts'
import { expandForLint, type ResolvedTree } from '../src/api.ts'

type Reference = Extract<Node, { type: 'link' | 'xref' }>

/** What the render resolves, by the source offset of the authored nodes. */
export interface ExpandedHeadings {
  readonly resolved: ResolvedTree
  readonly headings: ReadonlyMap<number, HeadingNode>
  /** The destination of each cross-reference and each link with a key, undefined where it has none. */
  readonly hrefs: ReadonlyMap<number, string | undefined>
}

function eachNode(document: DocumentNode, take: (node: Node, inHeading: boolean) => boolean): boolean {
  const pending: { node: Node, inHeading: boolean }[] = [{ node: document, inHeading: false }]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const { node } = entry
    if (take(node, entry.inHeading)) return true
    const inHeading = entry.inHeading || node.type === 'heading'
    forEachSlot(node, (children) => {
      for (let at = children.length - 1; at >= 0; at--) pending.push({ node: children[at]!, inHeading })
    }, undefined, document.extensions)
  }
  return false
}

function isReference(node: Node): node is Reference {
  return node.type === 'xref' || (node.type === 'link' && node.key !== undefined)
}

/** Whether a rule looks up a heading for some reference, and some heading holds a snippet use. */
function needsExpansion(document: DocumentNode): boolean {
  let use = false
  let reference = false
  return eachNode(document, (node, inHeading) => {
    use ||= inHeading && node.type === 'snippet_use'
    reference ||= node.type === 'link' ? node.key !== undefined || node.href?.startsWith('#') === true : node.type === 'xref'
    return use && reference
  })
}

/** Undefined where the authored tree answers every reference as the render does. */
export function expandedHeadings(source: string, authored: ResolvedTree): ExpandedHeadings | undefined {
  if (!source.includes('{{') || !needsExpansion(authored.document)) return undefined
  const resolved = expandForLint(authored)
  const headings = new Map<number, HeadingNode>()
  const hrefs = new Map<number, string | undefined>()
  eachNode(resolved.document, (node) => {
    const at = node.pos?.startOffset
    if (at === undefined) return false
    if (node.type === 'heading' && !headings.has(at)) headings.set(at, node)
    if (isReference(node) && !hrefs.has(at)) hrefs.set(at, node.href)
    return false
  })
  return { resolved, headings, hrefs }
}

/** `node` with the destination that the render gives it. */
export function withRenderedHref(node: Node, expanded: ExpandedHeadings): Node {
  const at = node.pos?.startOffset
  if (at === undefined || !isReference(node) || !expanded.hrefs.has(at)) return node
  const href = expanded.hrefs.get(at)
  if (href === node.href) return node
  const copy = { ...node }
  if (href === undefined) delete copy.href
  else copy.href = href
  return copy
}
