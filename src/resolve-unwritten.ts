// What resolution reads of content that is not written: unused footnote definitions and snippet definitions.
import {
  type BlockExtensionNode, captionedFence, childNodes, type FootnoteNode, forEachSlot,
  type InlineExtensionNode, type Node, SOURCE_ORDER,
} from './ast.ts'
import { attributesAct } from './include.ts'
import type { Reference, Scope, Walk } from './resolve.ts'
import { alignColumns } from './resolve-columns.ts'
import { rendersSlots } from './resolve-extension.ts'

export function visitReference(node: Reference, walk: Walk): void {
  if (node.key === undefined) return
  walk.references.push(node)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

/** Content below an unwritten footnote. `active` is false in the view of an extension that resolution does not visit. */
interface Unwritten { node: Node, rendered: boolean, active: boolean }

function isExtension(node: Node): node is BlockExtensionNode | InlineExtensionNode {
  return node.type === 'block_extension' || node.type === 'inline_extension'
}

/** C2-X-032: the slots of one view hold anchors. An authored claimed-fence caption does in both views (C2-X-082). */
function pushExtension(walk: Walk, node: BlockExtensionNode | InlineExtensionNode, outer: Unwritten,
  pending: Unwritten[], captions: Set<Node>): void {
  const fence = captionedFence(node)
  if (fence !== undefined && outer.active) captions.add(fence.caption)
  const rendered = rendersSlots(node, walk, outer.rendered)
  const plain = node.type === 'inline_extension' && !node.name.includes('.')
  forEachSlot(node, (nodes, step) => {
    const fallback = step === 'fallback'
    const shown = plain ? step === 'children' : fallback !== rendered && !(fallback && fence !== undefined)
    for (const below of nodes) pending.push({ node: below, rendered, active: outer.active && shown })
  }, SOURCE_ORDER, walk.declarations)
}

function noteId(walk: Walk, node: Node, active: boolean): void {
  const id = node.attrs?.id
  if (id === undefined || !attributesAct(node)) return
  if (active) walk.identified.push(node)
  else walk.reservedIds.push(id)
}

/**
 * C2-A-109: a reference in a footnote definition that no reference uses, or that a duplicate lost to (C2-B-085), still
 * resolves, although the note is not written. Only its references and authored ids are read: it takes no number and no id.
 */
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, scope: Scope): void {
  walk.scope = walk.scopes.get(footnote) ?? scope
  const captions = new Set<Node>()
  const pending: Unwritten[] = footnote.children.map((node) => ({ node, rendered: false, active: true }))
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, rendered } = next
    const active = next.active || captions.has(node)
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    if (node.type === 'xref') walk.xrefs.push(node)
    if (node.type === 'table') alignColumns(node, walk)
    noteId(walk, node, active)
    if (isExtension(node)) pushExtension(walk, node, { node, rendered, active }, pending, captions)
    else forEachSlot(node, (nodes) => { for (const below of nodes) pending.push({ node: below, rendered, active }) })
  }
}

/** C2-N-090: a snippet definition renders nothing; its references resolve, and its notes take no number. */
export function visitSnippetDefinition(walk: Walk, definition: Node): void {
  const pending: Node[] = [...childNodes(definition)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    forEachSlot(node, (nodes) => { for (const below of nodes) pending.push(below) })
  }
}

export function visitUnwritten(walk: Walk, children: readonly Node[], scope: Scope): void {
  children.forEach((child) => {
    if (child.type === 'include') visitUnwritten(walk, child.children ?? [], walk.scopes.get(child) ?? scope)
    if (child.type === 'footnote' && !walk.resolution.noteOf.has(child)) resolveUnwrittenFootnote(walk, child, scope)
  })
}
