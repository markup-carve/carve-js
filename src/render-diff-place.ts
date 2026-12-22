// renderDiff: writing one node of a resolved tree as the ordinary render writes it at its place.
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { renderTree, type ResolvedTree } from './api.ts'
import { FRAGMENT_DEPTHS } from './html.ts'
import { indentHtml } from './render-diff-layout.ts'
import { inert } from './render-diff-inert.ts'
import { type RenderOptions } from './options.ts'
import { snapshot } from './snapshot.ts'

/**
 * A resolved tree and the place of its blocks. Their HTML is indented by `depth`, the number of open sections. `base`
 * counts the levels of the containers around them, which indent the HTML later but which renderers read already.
 */
export type PlacedTree = ResolvedTree & { depth?: number, base?: number }

/** The parts of a block, written at its margin. */
export function atMargin(document: PlacedTree): PlacedTree {
  return { ...document, depth: 0, base: (document.base ?? 0) + (document.depth ?? 0) }
}

/** The blocks of a container, `levels` below it. Headings there render without a section wrapper. */
export function insideContainer(document: PlacedTree, levels: number): PlacedTree {
  return { ...atMargin({ ...document, base: (document.base ?? 0) + levels }),
    settings: { ...document.settings, sections: false } }
}

export function hasRenderers(document: ResolvedTree): boolean {
  return Object.keys(document.settings.renderers).length > 0
}

export function fragment(document: PlacedTree, node: Node, _options: RenderOptions | undefined, deleted = false): string {
  const html = placedFragment(document, node, 0)
  return deleted ? inert(html) : html
}

export function placedFragment(document: PlacedTree, node: Node, depth: number): string {
  // Another place matters to renderers alone, and raw HTML would lose its columns on the way back.
  const base = hasRenderers(document) && holds(document, node, part => rendered(document, part)) ? document.base ?? 0 : 0
  const input: ResolvedTree = { ...document, document: { ...document.document, children: [node] } as DocumentNode,
    resolution: { ...document.resolution, notes: [] } }
  if (depth + base > 0) FRAGMENT_DEPTHS.set(input.document, depth + base)
  const html = keepNode(document, node, () => renderTree(input))
  const indent = '  '.repeat(depth + base)
  const empty = !writesRaw(document, node) && html.split('\n').every(line => line === indent)
  return empty ? '' : indentHtml(html, -base)
}

/** A renderer may edit the nodes it receives, and every node is rendered more than once. */
export function keepNode<T>(document: ResolvedTree, node: Node, write: () => T): T {
  if (!hasRenderers(document)) return write()
  const restore = snapshot(node)
  try { return write() } finally { restore() }
}

const rendered = (document: ResolvedTree, node: Node): boolean =>
  node.type === 'block_extension' && Object.hasOwn(document.settings.renderers, node.name)

/** Whether blank HTML of `node` can be its raw HTML. The children of a rendered extension are up to its renderer. */
function writesRaw(document: ResolvedTree, node: Node): boolean {
  return node.type === 'raw_block' ||
    node.type === 'include' && holds(document, node, part => part.type === 'raw_block', part => rendered(document, part))
}

function holds(document: ResolvedTree, root: Node, wanted: (node: Node) => boolean,
  closed: (node: Node) => boolean = () => false): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (wanted(node)) return true
    if (!closed(node)) forEachSlot(node, nodes => { for (const child of nodes) pending.push(child) },
      undefined, document.document.extensions)
  }
  return false
}
