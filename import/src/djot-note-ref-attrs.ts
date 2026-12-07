// Preserve authored note-reference attributes across Djot's generated HTML attributes.
import type { HTMLRenderer } from '@markup-carve/djot-importer'
import { captionOf, childNodes, titleOf, type Node } from '../../src/ast.ts'

type DjotAttributeNode = Parameters<HTMLRenderer['renderAttributes']>[0]
const GENERATED_KEYS: ReadonlySet<string> = new Set(['href', 'role', 'data-footnote-ref'])

export function hasDjotNoteRefAttrs(node: DjotAttributeNode): boolean {
  return node.attributes !== undefined && Object.keys(node.attributes).some(key => GENERATED_KEYS.has(key.toLowerCase()))
}

/** Move authored values that would collide with the Djot HTML renderer's note-reference fields. */
export function carryDjotNoteRefAttrs(node: DjotAttributeNode, carrier: string): DjotAttributeNode {
  if (node.attributes === undefined || !hasDjotNoteRefAttrs(node)) return node
  const attributes: typeof node.attributes = Object.fromEntries(Object.entries(node.attributes).map(
    ([key, value]): [string, string] => [GENERATED_KEYS.has(key.toLowerCase()) ? `${carrier}-${key}` : key, value],
  ))
  return { ...node, attributes }
}

/** Restore carried values on the imported note-reference nodes in every AST slot. */
export function restoreDjotNoteRefAttrs(roots: readonly Node[], carrier: string | undefined): void {
  if (carrier === undefined) return
  const prefix = `${carrier}-`
  const pending = [...roots]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'footnote_ref' || node.type === 'inline_footnote') {
      for (const pair of node.attrs?.keyValues ?? []) {
        if (pair[0].startsWith(prefix)) pair[0] = pair[0].slice(prefix.length)
      }
    }
    const title = titleOf(node)
    const caption = captionOf(node)
    if (title !== undefined) pending.push(...title)
    if (caption !== undefined) pending.push(caption)
    pending.push(...childNodes(node))
  }
}
