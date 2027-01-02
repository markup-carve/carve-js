// renderDiff: writing one node of a resolved tree as the ordinary render writes it at its place.
import { type BlockQuoteNode, type DocumentNode, forEachSlot, type ListItemNode, type ListNode, type Node, type TableNode } from './ast.ts'
import { renderTree, type ResolvedTree } from './api.ts'
import { FRAGMENT_DEPTHS } from './html.ts'
import { RAW_WRITTEN } from './html-extensions.ts'
import { HIDDEN_RAW } from './html-inline.ts'
import { indentHtml, type NestedBodies } from './render-diff-layout.ts'
import { inert } from './render-diff-inert.ts'
import { isIncludedDefinition } from './render-diff-notes.ts'
import { type RenderOptions } from './options.ts'
import { snapshot } from './snapshot.ts'
import { carryNodeMarks, carrySnippetBudget } from './snippet-marks.ts'

/**
 * A resolved tree and the place of its blocks. Their HTML is indented by `depth`, the number of open sections. `base`
 * counts the levels of the containers around them, which indent the HTML later but which renderers read already. The HTML
 * of nested blocks waits in `bodies`, if given. `included` are the blocks that stand in
 * an expanded include.
 */
export type PlacedTree = ResolvedTree & { depth?: number, base?: number, bodies?: NestedBodies | undefined,
  included?: ReadonlySet<Node> | undefined }

export function levelOf(document: PlacedTree): number {
  return (document.base ?? 0) + (document.depth ?? 0)
}

/** The parts of a block, written at its margin. */
export function atMargin(document: PlacedTree): PlacedTree {
  return { ...document, depth: 0, base: levelOf(document) }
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

/** A table whose raw inline HTML is told apart from the tags of its cells, until `shownRaw` shows it. */
export function tableFragment(document: PlacedTree, table: TableNode): string {
  return placedFragment(document, table, 0, true)
}

/** `node` with other children, and the marks beside the tree that its tags read. */
function holding<T extends Node>(node: T, children: readonly Node[]): T {
  const copy: T = { ...node, children }
  carryNodeMarks([node], [copy])
  return copy
}

/** A quote or list stands on lines of its own, whatever it holds. */
function trimmed(node: Node): Node {
  if (node.type === 'include' && node.children !== undefined) return holding(node, node.children.map(trimmed))
  return (node.type === 'block_quote' || node.type === 'list') && !('caption' in node) ? holding(node, []) : node
}

/**
 * `node` for its own tags and the line its first block opens: nested quotes and lists that are compared on their own
 * are not rendered at every level around them. The label of a task reads all of its content, and a host function sees
 * what it is called with.
 */
export function shell<T extends ListNode | ListItemNode | BlockQuoteNode>(document: PlacedTree, node: T): T {
  if (hasRenderers(document) || document.settings.codeBlockRenderer || (node.type === 'list_item' && node.task !== undefined)) return node
  const children = node.type === 'list' ? node.children.map((item) => item.task === undefined ? holding(item, []) : item)
    : node.children.map(trimmed)
  return holding(node, children)
}

export function placedFragment(document: PlacedTree, node: Node, depth: number, hidesRaw = false): string {
  // A document writes them in their runs, a container nowhere.
  if (isIncludedDefinition(node, document.included)) return ''
  // Another place matters to renderers alone, and raw HTML would lose its columns on the way back.
  const base = hasRenderers(document) && holds(document, node, part => rendered(document, part)) ? document.base ?? 0 : 0
  const children = node.type === 'document' ? node.children : [node]
  const input: ResolvedTree = { ...document, document: { ...document.document, children } as DocumentNode,
    resolution: { ...document.resolution, notes: [] } }
  carrySnippetBudget(document.document, input.document)
  if (hidesRaw) HIDDEN_RAW.add(input.document)
  if (depth + base > 0) FRAGMENT_DEPTHS.set(input.document, depth + base)
  const html = keepNode(document, node, () => renderTree(input))
  const indent = '  '.repeat(depth + base)
  const raw = (node.type === 'raw_block' || document.included?.has(node) === true) && RAW_WRITTEN.has(input.document)
  return !raw && html.split('\n').every(line => line === indent) ? '' : indentHtml(html, -base)
}

/** A renderer may edit the nodes it receives, and every node is rendered more than once. */
export function keepNode<T>(document: ResolvedTree, node: Node, write: () => T): T {
  if (!hasRenderers(document)) return write()
  const restore = snapshot(node)
  try { return write() } finally { restore() }
}

/** Whether the engine alone writes the HTML of `document`, so each element it opens is closed. */
export function isOwnHtml(document: ResolvedTree): boolean {
  return !hasRenderers(document) && !document.settings.codeBlockRenderer &&
    (!document.settings.rawHtml || !holds(document, document.document, ({ type }) => type === 'raw_block' || type === 'raw_inline'))
}

const rendered = (document: ResolvedTree, node: Node): boolean =>
  node.type === 'block_extension' && Object.hasOwn(document.settings.renderers, node.name)

function holds(document: ResolvedTree, root: Node, wanted: (node: Node) => boolean): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (wanted(node)) return true
    forEachSlot(node, nodes => { for (const child of nodes) pending.push(child) }, undefined, document.document.extensions)
  }
  return false
}
