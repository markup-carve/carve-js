// The directive that places endnotes is a top-level block after include expansion.
// Retain include ownership on both sides of that block for roundtrip templates.
import type { DocumentNode, Node } from './ast.ts'
import type { RenderedDocument } from './html.ts'
import { indentHtml } from './render-diff-layout.ts'

type Children = DocumentNode['children']

export function notesDirective(node: Node | undefined): boolean {
  return node?.type === 'directive' && node.kind === 'footnotes'
}

export function placementBlocks(children: Children): Children {
  for (const [at, node] of children.entries()) {
    if (notesDirective(node)) break
    if (node.type !== 'include' || !node.children) continue
    const inside = placementBlocks(node.children)
    const index = inside.findIndex(notesDirective)
    const host = inside[index]
    if (host === undefined) continue
    const blocks = children.slice(0, at)
    if (index > 0) blocks.push({ ...node, children: inside.slice(0, index) })
    blocks.push(host)
    if (index + 1 < inside.length) blocks.push({ ...node, children: inside.slice(index + 1) })
    return blocks.concat(children.slice(at + 1))
  }
  return children
}

// documentSteps applies the target heading depth once to each block.
export function relativeNotes(section?: RenderedDocument['noteSection']): { noteSection: string, noteBody: string } {
  if (!section) return { noteSection: '', noteBody: '' }
  return { noteSection: indentHtml(section.html, -section.level), noteBody: indentHtml(section.body, -section.level) }
}
